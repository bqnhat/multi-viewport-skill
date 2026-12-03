const fs = require('fs');
const path = require('path');
const stampLib = require('../viewport-stamp.cjs');
const snapshotLib = require('../viewport-snapshot.cjs');
const { pickSizes } = require('../viewport-sizes.cjs');
const { parseArgs, readSizes } = require('./args.cjs');
const { cpuTimes } = require('./util.cjs');

const loadRun = (argv) => {
  const args = parseArgs(argv);
  const configPath = path.resolve(args.config);
  const configName = path.basename(configPath).replace(/\.c?js$/, '');
  const cfg = require(configPath);
  const sizes = pickSizes({
    viewerSizes: cfg.sizes ? [] : readSizes(),
    configSizes: cfg.sizes,
    configLandscape: cfg.landscape,
    argSizes: args.sizes,
    argLandscape: args.landscape,
  });
  const modes = args.frames ?? cfg.frames ?? ['bars', 'screen'];
  const frames = modes.flatMap((mode) =>
    sizes.map(([device, W, H, barsH = H, lvh = H]) => ({
      key: `${W}x${H}-${mode}`,
      device,
      mode,
      size: `${W}x${H}`,
      width: W,
      height: mode === 'screen' ? H : barsH,
      lvh,
    })),
  );
  const cases = cfg.cases.filter((c) => !args.only || args.only.includes(c.name));
  const out = path.resolve(cfg.out);
  fs.mkdirSync(path.join(out, 'shots'), { recursive: true });
  const allow = cfg.allow ?? /(^|\/)((new-)?(get|search|download)-[\w-]+|login)$/;
  const apiPattern = cfg.apiPattern ?? '**/api/**';
  const apiOrigin = cfg.apiOrigin ? new URL(cfg.apiOrigin).origin : null;
  const casesAtOnce = args.casesAtOnce ?? cfg.casesAtOnce ?? 1;
  const lanes = args.lanes && casesAtOnce <= 1;
  const staticDir = args.staticDir ?? cfg.staticDir;
  return { args, configPath, configName, cfg, frames, cases, out, allow, apiPattern, apiOrigin, casesAtOnce, lanes, staticDir };
};

const pickApiMode = (run) => {
  const { args, cfg, apiOrigin } = run;
  const assetOrigins = new Set((cfg.assetOrigins ?? []).map((o) => new URL(o).origin));
  const apiMode = args.api ?? cfg.api ?? 'live';
  if (!['live', 'record', 'replay'].includes(apiMode)) throw new Error(`api takes live, record or replay, not ${apiMode}`);
  run.assetOrigins = assetOrigins;
  run.apiMode = apiMode;
};

const checkStamp = (run) => {
  const { args, staticDir } = run;
  let stamp = null;
  if (staticDir) {
    const checked = stampLib.check(path.resolve(staticDir));
    stamp = checked.stamp;
    if (!stamp) console.log(`no build stamp in ${staticDir}: run viewport-stamp.cjs after building to catch a stale build`);
    if (checked.stale) {
      console.error(`stale build: ${checked.reason}`);
      if (!args.staleOk) {
        console.error('rebuild it or pass --stale-ok');
        process.exit(5);
      }
    }
  }
  run.stamp = stamp;
};

const openSnapshot = (run) => {
  const { cfg, apiMode, configName, apiOrigin } = run;
  let snap = null;
  try {
    snap = snapshotLib.open({
      mode: apiMode,
      name: configName,
      origin: apiOrigin ?? cfg.baseUrl,
      ttlMs: cfg.snapshotTtlMs,
      dir: cfg.snapshotDir,
    });
  } catch (error) {
    console.error(error.message);
    process.exit(6);
  }
  run.snap = snap;
};

const startClock = (run) => {
  run.started = Date.now();
  run.cpuStart = cpuTimes();
  run.runnerCpuStart = process.cpuUsage();
  run.cpuPrev = run.cpuStart;
  run.cpuMax = 0;
  run.cpuTimer = setInterval(() => {
    const now = cpuTimes();
    run.cpuMax = Math.max(run.cpuMax, 1 - (now.idle - run.cpuPrev.idle) / Math.max(1, now.total - run.cpuPrev.total));
    run.cpuPrev = now;
  }, 1000);
  run.cpuTimer.unref();
};

const launch = async (run) => {
  const { cfg } = run;
  const { chromium } = cfg.playwright();
  startClock(run);
  run.browser = await chromium.launch();
  run.storageState = typeof cfg.storageState === 'string' ? JSON.parse(fs.readFileSync(cfg.storageState, 'utf8')) : cfg.storageState;
};

const trafficState = (cfg) => {
  const pauseMax = cfg.stgPauseMaxMs ?? 30000;
  return {
    stgCap: cfg.stgConcurrency ?? 6,
    stgBudget: cfg.maxStgRequests ?? 400,
    stgRate: cfg.stgRate ?? null,
    retryWindow: cfg.stgRetryWindowMs ?? 60000,
    pauseMax,
    outageMax: cfg.stgOutageMs ?? 180000,
    stg: { inflight: 0, maxInflight: 0, queued: 0, attempts: 0, retries: 0, htmlFirst: 0, pacedMs: 0 },
    breaker: {
      open: false,
      until: 0,
      streak: 0,
      probing: 0,
      probes: 0,
      apiWaiting: 0,
      openedAt: 0,
      outageFrom: 0,
      lastTrip: 0,
      opens: 0,
      openMs: 0,
    },
    idleGap: pauseMax + (cfg.timeout ?? 20000) + 5000,
    sent: [],
    endpoints: new Map(),
    waiters: [],
    extCap: cfg.assetConcurrency ?? 6,
    ext: { inflight: 0, waiters: [], attempts: 0, bad: 0 },
    badEntries: new Set(),
  };
};

const pageState = (cfg, args) => ({
  quietTypes: cfg.quietTypes ?? ['document', 'script', 'stylesheet', 'xhr', 'fetch'],
  quietIgnore: cfg.quietIgnore ?? /__uno\.css|\/@vite\/client/,
  activity: new WeakMap(),
  waits: {
    preWait: 600,
    settle: 400,
    afterClickMs: 300,
    reuseWait: 200,
    idle: 500,
    ...(args.fast ? { preWait: 200, settle: 150, afterClickMs: 100, reuseWait: 100, idle: 300 } : {}),
    ...cfg.waits,
  },
  stepTimeout: cfg.stepTimeout ?? 15000,
  openSelector: cfg.openSelector ?? '.v-overlay--active > .v-overlay__content, .v-navigation-drawer--active',
  recent: [],
  ready: cfg.ready ?? '#app > *',
});

const initState = (run) => {
  const { cfg, args } = run;
  Object.assign(run, trafficState(cfg), pageState(cfg, args), {
    caseOf: new WeakMap(),
    cache: new Map(),
    stats: { network: 0, cached: 0, stubbed: 0, overridden: 0, failed: 0, assets: 0, assetsCached: 0, replayed: 0, wsMocked: 0 },
    closing: false,
    trail: [],
    at: () => ((Date.now() - run.started) / 1000).toFixed(1),
    blocked: [],
    failures: new Map(),
    apiBad: new WeakMap(),
    routed: new WeakSet(),
    images: new Map(),
    pageStats: { opened: 0, openMs: 0, closeMs: 0 },
    stopReason: null,
    navOf: new WeakMap(),
    assetCache: new Map(),
    staticFiles: new Map(),
    results: [],
  });
};

module.exports = { loadRun, pickApiMode, checkStamp, openSnapshot, launch, initState };
