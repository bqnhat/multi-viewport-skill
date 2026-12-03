const { sleep } = require('./util.cjs');

const acquire = (run) => {
  const { stg, stgCap, waiters } = run;
  if (stg.inflight < stgCap) {
    stg.inflight++;
    stg.maxInflight = Math.max(stg.maxInflight, stg.inflight);
    return Promise.resolve();
  }
  stg.queued++;
  return new Promise((r) => waiters.push(r));
};
const release = (run) => {
  const { stg, waiters } = run;
  const next = waiters.shift();
  if (next) next();
  else stg.inflight--;
};
const halt = (run) => new Error(run.stopReason ?? 'closing');

const fetchExternal = async (run, route, pathname) => {
  const { ext, extCap, trail, at } = run;
  if (run.closing || run.stopReason) throw halt(run);
  if (ext.inflight < extCap) ext.inflight++;
  else await new Promise((r) => ext.waiters.push(r));
  const t0 = Date.now();
  try {
    ext.attempts++;
    const res = await route.fetch();
    const body = await res.body();
    const type = res.headers()['content-type'] ?? 'application/octet-stream';
    const transient = /text\/html/.test(type) || res.status() >= 500 || res.status() === 429;
    if (transient) ext.bad++;
    trail.push(`${at()} ${pathname} ext ${res.status()}${transient ? ' bad' : ''} ${Date.now() - t0}ms`);
    return { status: res.status(), headers: { 'content-type': type }, body, bad: transient, transient };
  } finally {
    const next = ext.waiters.shift();
    if (next) next();
    else ext.inflight--;
  }
};

const closeBreaker = (run) => {
  const { breaker, trail, at } = run;
  if (!breaker.open) return;
  breaker.open = false;
  breaker.probing = 0;
  breaker.streak = 0;
  breaker.openMs += Date.now() - breaker.openedAt;
  trail.push(`${at()} breaker closed`);
};
const tripBreaker = (run, probe) => {
  const { breaker, trail, at, idleGap, pauseMax, outageMax } = run;
  const now = Date.now();
  if (!breaker.open) {
    breaker.open = true;
    breaker.opens++;
    breaker.openedAt = now;
    breaker.outageFrom = now;
    breaker.streak = 1;
  } else if (probe) {
    if (now - breaker.lastTrip > idleGap) breaker.outageFrom = now;
    breaker.streak++;
  }
  breaker.lastTrip = now;
  const pause = Math.min(pauseMax, 2000 * 2 ** (breaker.streak - 1));
  breaker.until = Math.max(breaker.until, now + pause);
  if (probe && breaker.probing === probe) breaker.probing = 0;
  trail.push(`${at()} breaker ${probe ? 'probe failed' : 'open'} ${pause}ms`);
  if (now - breaker.outageFrom > outageMax) run.stopReason ??= `stg outage: answers blocked for over ${outageMax / 1000} s`;
};
const passBreaker = async (run, asset) => {
  const { breaker } = run;
  if (!asset) breaker.apiWaiting++;
  try {
    for (;;) {
      if (!breaker.open || run.stopReason || run.closing) return 0;
      const wait = breaker.until - Date.now();
      if (wait > 0) await sleep(Math.min(wait, 500));
      else if (!breaker.probing && (!asset || !breaker.apiWaiting)) {
        breaker.probing = ++breaker.probes;
        return breaker.probing;
      } else await sleep(asset ? 200 : 50);
    }
  } finally {
    if (!asset) breaker.apiWaiting--;
  }
};
const dropProbe = (run, probe) => {
  const { breaker } = run;
  if (probe && breaker.probing === probe) breaker.probing = 0;
};
const pace = async (run) => {
  const { stg, stgRate, sent } = run;
  if (!stgRate) return;
  for (;;) {
    const now = Date.now();
    while (sent.length && sent[0] <= now - stgRate.ms) sent.shift();
    if (sent.length < stgRate.limit) {
      sent.push(now);
      return;
    }
    const wait = sent[0] + stgRate.ms - now + 10;
    stg.pacedMs += wait;
    await sleep(wait);
  }
};
const readAnswer = (run, res, body, { pathname, attempt, probe, asset, sentAt }) => {
  const { stg, trail, at } = run;
  const type = res.headers()['content-type'] ?? 'application/json';
  const html = /text\/html/.test(type);
  if (attempt === 0 && html) stg.htmlFirst++;
  trail.push(`${at()} ${pathname} a${attempt}${probe ? ' probe' : ''} ${res.status()}${html ? ' html' : ''} ${Date.now() - sentAt}ms`);
  const transient = html || res.status() >= 500 || res.status() === 429;
  return { status: res.status(), headers: { 'content-type': type }, body, bad: transient || (!asset && res.status() >= 400), transient };
};
const fetchKey = async (run, route, pathname, { asset = false, external = false } = {}) => {
  const { stg, breaker, trail, at, endpoints, stgBudget, retryWindow } = run;
  if (external) return fetchExternal(run, route, pathname);
  const e = endpoints.get(pathname) ?? { fetches: 0, attempts: 0, ms: 0 };
  endpoints.set(pathname, e);
  e.fetches++;
  const begun = Date.now();
  for (let attempt = 0; ; ) {
    const probe = await passBreaker(run, asset);
    let res;
    let body;
    let sentAt = 0;
    try {
      if (run.stopReason || run.closing) throw halt(run);
      await acquire(run);
      try {
        await pace(run);
        if (run.stopReason || run.closing) throw halt(run);
        if (breaker.open && !probe) continue;
        if (stg.attempts >= stgBudget) {
          run.stopReason ??= `stg budget: ${stgBudget} requests`;
          throw new Error('stg budget');
        }
        stg.attempts++;
        e.attempts++;
        sentAt = Date.now();
        res = await route.fetch();
        body = await res.body();
      } finally {
        release(run);
        if (sentAt) e.ms += Date.now() - sentAt;
      }
    } catch (error) {
      if (sentAt) {
        trail.push(`${at()} ${pathname} a${attempt} error ${String(error.message).split('\n')[0].slice(0, 80)}`);
        if (probe && !asset && !run.closing) tripBreaker(run, probe);
      }
      throw error;
    } finally {
      dropProbe(run, probe);
    }
    const hit = readAnswer(run, res, body, { pathname, attempt, probe, asset, sentAt });
    if (!hit.transient) {
      if (probe && (!asset || !breaker.apiWaiting)) closeBreaker(run);
      return hit;
    }
    if (asset) {
      if (probe) {
        breaker.until = Math.max(breaker.until, Date.now() + 2000);
        breaker.lastTrip = Date.now();
      }
      return hit;
    }
    tripBreaker(run, probe);
    if (Date.now() - begun >= retryWindow) return hit;
    attempt++;
    stg.retries++;
  }
};

module.exports = { fetchKey, halt };
