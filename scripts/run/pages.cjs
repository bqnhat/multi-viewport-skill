const fs = require('fs');
const { FREEZE, HELPERS, STABLE } = require('./page-scripts.cjs');
const { handle, asset } = require('./routes.cjs');
const { serveStatic } = require('./static.cjs');
const { sleep } = require('./util.cjs');

const makeContext = async (run, f) => {
  const { cfg, browser, storageState, measureSrc, staticDir, baseOrigin, apiOrigin, assetOrigins, apiPattern, stats } = run;
  const context = await browser.newContext({
    storageState,
    viewport: { width: f.width, height: f.height },
    deviceScaleFactor: cfg.scale ?? 1,
  });
  context.setDefaultTimeout(cfg.timeout ?? 20000);
  await context.addInitScript(FREEZE);
  await context.addInitScript(HELPERS);
  if (measureSrc) await context.addInitScript(measureSrc);
  if (cfg.resetStoragePrefixes?.length) {
    await context.addInitScript((prefixes) => {
      try {
        for (const key of Object.keys(localStorage)) if (prefixes.some((p) => key.startsWith(p))) localStorage.removeItem(key);
      } catch {}
    }, cfg.resetStoragePrefixes);
  }
  if (staticDir)
    await context.route(
      (u) => u.origin === baseOrigin,
      (route) => serveStatic(run, route).catch(() => route.abort().catch(() => {})),
    );
  if (apiOrigin) await context.route((u) => u.origin === apiOrigin && !u.pathname.startsWith('/api/'), asset(run));
  if (assetOrigins.size) await context.route((u) => assetOrigins.has(u.origin), asset(run));
  await context.route(apiPattern, handle(run));
  await context.routeWebSocket(/^wss?:\/\//, () => {
    stats.wsMocked++;
  });
  return context;
};
const openContexts = async (run) => {
  const { cfg, lanes, casesAtOnce, frames } = run;
  run.baseOrigin = new URL(cfg.baseUrl).origin;
  run.measureSrc = cfg.measureScript ? fs.readFileSync(cfg.measureScript, 'utf8') : null;
  run.slots = await Promise.all(
    Array.from({ length: lanes ? 1 : Math.max(1, casesAtOnce) }, () => Promise.all(frames.map((f) => makeContext(run, f)))),
  );
};

const track = (run, p) => {
  const { activity, images, quietTypes, quietIgnore } = run;
  const state = { inflight: new Set(), last: Date.now(), errors: [] };
  activity.set(p, state);
  p.on('dialog', (d) => (d.type() === 'beforeunload' ? d.accept() : d.dismiss()).catch(() => {}));
  const redact = (s) => s.replace(/([?&](?:token|sid|authorization)=)[^&'"\s]+/gi, '$1<redacted>');
  p.on('pageerror', (e) => state.errors.push(redact(`pageerror: ${e.message}`).slice(0, 200)));
  p.on('console', (m) => {
    if (m.type() === 'error') state.errors.push(redact(`console: ${m.text()}`).slice(0, 200));
  });
  p.on('crash', () => {
    state.crashed = true;
  });
  const end = (q) => {
    if (state.inflight.delete(q)) state.last = Date.now();
  };
  p.on('request', (q) => {
    if (q.resourceType() === 'image') {
      const host = /^https?:\/\/([^/]+)/.exec(q.url())?.[1];
      if (host) images.set(host, (images.get(host) ?? 0) + 1);
    }
    if (!quietTypes.includes(q.resourceType()) || quietIgnore.test(q.url())) return;
    state.inflight.add(q);
    state.last = Date.now();
  });
  p.on('requestfinished', end);
  p.on('requestfailed', end);
};
const quiet = async (run, p, { idle = run.waits.idle, timeout = 8000 } = {}) => {
  const { activity } = run;
  const state = activity.get(p);
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (!state.inflight.size && Date.now() - state.last >= idle) return true;
    await sleep(100);
  }
  return [...state.inflight];
};
const gate = async (run, p, ms, { imgs = true } = {}) => {
  const { activity, openSelector } = run;
  const state = activity.get(p);
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (!state.inflight.size && Date.now() - state.last >= 150 && (await p.evaluate(STABLE, { sel: openSelector, imgs }))) return true;
    await sleep(50);
  }
  return false;
};

const openPage = async (run, holder, context) => {
  const { pageStats } = run;
  const t0 = Date.now();
  holder.p = await context.newPage();
  track(run, holder.p);
  holder.openMs = Date.now() - t0;
  pageStats.opened++;
  pageStats.openMs += holder.openMs;
};
const closePage = async (run, holder) => {
  const { pageStats } = run;
  if (!holder.p) return;
  const t0 = Date.now();
  await holder.p.close().catch(() => {});
  pageStats.closeMs += Date.now() - t0;
  holder.p = null;
};

module.exports = { openContexts, quiet, gate, openPage, closePage };
