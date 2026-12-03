const fs = require('fs');
const path = require('path');
const { quiet, gate, openPage, closePage } = require('./pages.cjs');
const { runStep, openCount, closeAll } = require('./steps.cjs');
const { sleep, safe } = require('./util.cjs');

const solo = (c) => c.reuse === false || !c.steps?.length || !!c.respond;
const dirty = (c) => c.dirty ?? (c.steps ?? []).some(([kind]) => ['tab', 'state', 'clickAll'].includes(kind));
const fits = (c, f) => !c.frames || c.frames(f);
const buildGroups = (run) => {
  const { args, cfg, cases } = run;
  const groups = [];
  if (args.reuse || cfg.reuse) {
    const byPath = new Map();
    for (const c of cases) {
      if (solo(c)) groups.push([c]);
      else if (byPath.has(c.path)) byPath.get(c.path).push(c);
      else {
        const g = [c];
        byPath.set(c.path, g);
        groups.push(g);
      }
    }
    for (const g of groups) g.sort((x, y) => dirty(x) - dirty(y));
  } else groups.push(...cases.map((c) => [c]));
  run.groups = groups;
};

const unsure = (r) => !!(r.apiBad || r.apiPending?.length || r.pendingApi || r.gateTimeout || r.readyMiss || r.crashed);
const apiHole = (r) => !!(r.apiBad || r.apiPending?.length || r.pendingApi);

const waitReady = async (run, p, sel, badFrom = run.apiBad.get(p) ?? 0) => {
  const { cfg, activity, apiBad, routed, breaker } = run;
  let end = Date.now() + 30000;
  const hardEnd = end + 120000;
  for (;;) {
    const ok = await p
      .evaluate(([s, login]) => !!document.querySelector(s) || (login != null && location.pathname === login), [sel, cfg.loginPath ?? null])
      .catch(() => false);
    if (ok) return true;
    if (activity.get(p).crashed) throw new Error('page crashed');
    if ((apiBad.get(p) ?? 0) > badFrom && ![...activity.get(p).inflight].some((q) => routed.has(q))) return false;
    if (breaker.open && breaker.apiWaiting && end < hardEnd) end += 50;
    if (Date.now() > end) throw new Error(`ready timeout: ${sel}`);
    await sleep(50);
  }
};
const loggedOut = (run, p) => !!run.cfg.loginPath && new URL(p.url()).pathname === run.cfg.loginPath;

const startJob = (run, holder, f, c) => {
  const { activity, caseOf, apiBad } = run;
  const p = holder.p;
  const state = activity.get(p);
  caseOf.set(p, c);
  const row = { case: c.name, frame: f.key, device: f.device, mode: f.mode, size: f.size, viewport: `${f.width}x${f.height}`, t: {} };
  if (holder.openMs != null) {
    row.t.open = holder.openMs;
    holder.openMs = null;
  }
  const errorsFrom = state.errors.length;
  let last = Date.now();
  const mark = (phase) => {
    const now = Date.now();
    row.t[phase] = now - last;
    last = now;
  };
  return { p, c, f, state, row, errorsFrom, badFrom: apiBad.get(p) ?? 0, mark, reused: false };
};
const loadCase = async (run, job) => {
  const { cfg, navOf, apiBad, routed, waits, ready } = run;
  const { p, c, state, row, mark } = job;
  state.inflight.clear();
  state.last = Date.now();
  navOf.set(p, (navOf.get(p) ?? 0) + 1);
  job.badFrom = apiBad.get(p) ?? 0;
  await p.goto(cfg.baseUrl + c.path, { waitUntil: 'domcontentloaded' });
  mark('goto');
  if (!(await waitReady(run, p, c.ready ?? ready, job.badFrom))) throw new Error('api failed before the page was ready');
  if (loggedOut(run, p)) throw new Error('not logged in');
  state.last = Date.now();
  mark('ready');
  const when = cfg.readyWhen?.[c.path];
  if (when) {
    if (
      !(await p.waitForFunction(when, null, { timeout: 5000 }).then(
        () => true,
        () => false,
      ))
    )
      row.readyMiss = true;
    mark('readyWhen');
  }
  const settled = await quiet(run, p);
  if (settled !== true) {
    row.pending = settled.map((q) => new URL(q.url()).pathname);
    if (settled.some((q) => routed.has(q))) row.pendingApi = true;
  }
  mark('idle');
  await sleep(c.preWait ?? cfg.preWait ?? waits.preWait);
};
const enterCase = async (run, job, lane) => {
  const { waits } = run;
  const { p, row, mark } = job;
  const reused = lane.loaded && (await closeAll(run, p, lane.base));
  job.reused = reused;
  if (lane.loaded) row.reused = reused;
  if (reused) {
    mark('close');
    await sleep(waits.reuseWait);
  } else {
    if (lane.loaded) mark('close');
    await loadCase(run, job);
  }
  mark('preWait');
  lane.loaded = false;
};
const actCase = async (run, job, lane) => {
  const { cfg, waits } = run;
  const { p, c, row, mark, reused } = job;
  lane.base = await openCount(run, p);
  let firstClick = true;
  for (const step of c.steps ?? []) {
    if (firstClick && step[0] === 'click') {
      lane.base = await openCount(run, p);
      firstClick = false;
    }
    await runStep(run, p, step, { reused, row });
  }
  mark('steps');
  if (c.expect !== false) {
    const sel = c.expect ?? cfg.expect ?? '.v-overlay--active > .v-overlay__content';
    const ok = await p
      .waitForFunction((s) => [...document.querySelectorAll(s)].some((e) => e.getBoundingClientRect().height > 0), sel, { timeout: 8000 })
      .then(() => true)
      .catch(() => false);
    row.note = ok ? 'open' : 'NOT-OPEN';
  }
  mark('expect');
  const settle = c.settle ?? cfg.settle;
  if (settle != null) await sleep(settle);
  else if (cfg.gate === false) await sleep(waits.settle);
  else if (!(await gate(run, p, cfg.gateMs ?? 2000))) row.gateTimeout = true;
  mark('settle');
};
const measureCase = async (run, job) => {
  const { args, cfg, out, routed } = run;
  const { p, c, f, state, row, mark } = job;
  const apiPending = [...state.inflight].filter((q) => routed.has(q)).map((q) => new URL(q.url()).pathname);
  if (apiPending.length) row.apiPending = apiPending;
  row.measure = cfg.measure ? await p.evaluate(cfg.measure) : null;
  const layout = await p.evaluate(
    (lvh) => ({
      hScroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      vh: window.__vpRun.vhRisk(lvh).filter((x) => x.overflowOnPhone > 0),
    }),
    f.lvh,
  );
  row.hScroll = layout.hScroll;
  row.vh = layout.vh;
  mark('measure');
  if (args.shots) {
    const dir = path.join(out, 'shots', safe(c.name));
    fs.mkdirSync(dir, { recursive: true });
    await p.screenshot({ path: path.join(dir, `${f.key}.png`) });
  }
  mark('shot');
};
const failCase = async (run, job, holder, error) => {
  const { args, out, routed } = run;
  const { p, c, f, state, row, errorsFrom } = job;
  row.error = String(error.message).split('\n')[0].slice(0, 200);
  row.pageErrors = [...new Set(state.errors.slice(errorsFrom))].slice(0, 5);
  if ([...state.inflight].some((q) => routed.has(q))) row.pendingApi = true;
  if (args.shots && !p.isClosed()) {
    const dir = path.join(out, 'shots', safe(c.name));
    fs.mkdirSync(dir, { recursive: true });
    await p.screenshot({ path: path.join(dir, `${f.key}-error.png`) }).catch(() => {});
  }
  if (state.crashed) row.crashed = true;
  if (p.isClosed() || state.crashed || /crash|closed|Target/i.test(row.error)) await closePage(run, holder);
  if (row.error === 'not logged in') run.stopReason ??= 'not logged in';
};
const finishJob = (run, job, sink) => {
  const { apiBad, recent } = run;
  const { p, row } = job;
  if ((apiBad.get(p) ?? 0) > job.badFrom) row.apiBad = true;
  recent.push(!!row.error && !apiHole(row));
  if (recent.length > 28) recent.shift();
  if (recent.filter(Boolean).length >= 14) run.stopReason ??= 'tripwire: 14 of the last 28 rows failed without an API cause';
  sink(row);
};
const runCases = async (run, holder, f, context, list, sink) => {
  const { activity } = run;
  const lane = { loaded: false, base: 0 };
  for (const c of list) {
    if (run.stopReason) break;
    if (!holder.p || holder.p.isClosed() || activity.get(holder.p).crashed) {
      await closePage(run, holder);
      await openPage(run, holder, context);
      lane.loaded = false;
    }
    const job = startJob(run, holder, f, c);
    try {
      await enterCase(run, job, lane);
      await actCase(run, job, lane);
      await measureCase(run, job);
      lane.loaded = !dirty(c);
    } catch (error) {
      lane.loaded = false;
      await failCase(run, job, holder, error);
    }
    finishJob(run, job, sink);
  }
};

module.exports = { fits, buildGroups, unsure, waitReady, loggedOut, runCases };
