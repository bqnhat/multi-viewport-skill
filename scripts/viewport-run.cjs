const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const stampLib = require('./viewport-stamp.cjs');
const snapshotLib = require('./viewport-snapshot.cjs');
const contactLib = require('./viewport-contact.cjs');
const { pickSizes } = require('./viewport-sizes.cjs');

const VIEWER = path.join(__dirname, 'viewport-viewer.js');
const FREEZE = `(() => {
  const css = '*, *::before, *::after { transition-duration: 0s !important; transition-delay: 0s !important; animation-duration: 0s !important; animation-delay: 0s !important; scrollbar-width: none; }';
  const add = () => {
    const style = document.createElement('style');
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
  };
  if (document.documentElement) add();
  else document.addEventListener('readystatechange', add, { once: true });
  const nativeAnimate = Element.prototype.animate;
  Element.prototype.animate = function (keyframes, options) {
    const zeroed = typeof options === 'object' && options ? { ...options, duration: 0, delay: 0, endDelay: 0 } : 0;
    const animation = nativeAnimate.call(this, keyframes, zeroed);
    try {
      animation.finish();
    } catch {}
    return animation;
  };
  if (navigator.sendBeacon) navigator.sendBeacon = () => true;
})();`;

const HELPERS = `(() => {
  const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const find = (selector, text) => [...document.querySelectorAll(selector)].find((el) => visible(el) && (text == null || el.textContent.trim() === text)) ?? null;
  const waitFor = async (selector, text, timeout) => {
    const end = Date.now() + timeout;
    for (;;) {
      const el = find(selector, text);
      if (el || Date.now() > end) return el;
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  const setState = (key, value) => {
    const app = document.querySelector('#app').__vue_app__;
    const seen = new Set();
    let n = 0;
    const walk = (v) => {
      if (!v || typeof v !== 'object' || seen.has(v)) return;
      seen.add(v);
      const c = v.component;
      if (c) {
        if (c.setupState && Object.prototype.hasOwnProperty.call(c.setupState, key)) {
          c.setupState[key] = value;
          n++;
        }
        walk(c.subTree);
      }
      if (v.suspense) walk(v.suspense.activeBranch);
      if (Array.isArray(v.children)) v.children.forEach(walk);
      if (Array.isArray(v.dynamicChildren)) v.dynamicChildren.forEach(walk);
    };
    walk(app._instance.subTree);
    return n;
  };
  const vhRisk = (lvh, limit = 30) => {
    const frameH = document.documentElement.clientHeight;
    const unit = /(-?[\\d.]+)l?vh\\b/;
    const props = ['height', 'max-height', 'min-height'];
    const found = [];
    const seen = new Set();
    const add = (el, prop, value) => {
      if (found.length >= limit || seen.has(el) || !value || !visible(el)) return;
      const m = value.match(unit);
      if (!m) return;
      seen.add(el);
      const grows = Math.round((Number(m[1]) * (lvh - frameH)) / 100);
      const r = el.getBoundingClientRect();
      found.push({ cls: String(el.className).slice(0, 60), prop, value, bottom: Math.round(r.bottom), grows, overflowOnPhone: Math.max(0, Math.round(r.bottom + grows - frameH)) });
    };
    const walk = (rules) => {
      for (const rule of rules) {
        if (rule.cssRules && !rule.selectorText) {
          walk(rule.cssRules);
          continue;
        }
        if (!rule.selectorText || !rule.style) continue;
        for (const prop of props) {
          const value = rule.style.getPropertyValue(prop);
          if (!value || !unit.test(value)) continue;
          let els = [];
          try {
            els = document.querySelectorAll(rule.selectorText);
          } catch {}
          for (const el of els) add(el, prop, value);
        }
      }
    };
    for (const sheet of document.styleSheets) {
      try {
        walk(sheet.cssRules);
      } catch {}
    }
    for (const el of document.querySelectorAll('[style*="vh"]')) for (const prop of props) add(el, prop, el.style.getPropertyValue(prop));
    return found;
  };
  window.__vpRun = { visible, find, waitFor, setState, vhRisk };
})();`;

const STABLE = async ({ sel, imgs }) => {
  if (document.fonts && document.fonts.status !== 'loaded') return false;
  const inView = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  };
  if (imgs && [...document.querySelectorAll('.v-overlay--active img')].some((img) => !img.complete && inView(img))) return false;
  const snap = () =>
    JSON.stringify([
      document.documentElement.scrollWidth,
      ...[...document.querySelectorAll(sel)].map((el) => {
        const r = el.getBoundingClientRect();
        return [r.x, r.y, r.width, r.height];
      }),
    ]);
  const frame = () =>
    new Promise((resolve) => {
      requestAnimationFrame(() => resolve());
      setTimeout(resolve, 50);
    });
  const end = performance.now() + 500;
  let prev = snap();
  let same = 0;
  while (performance.now() < end) {
    await frame();
    const now = snap();
    same = now === prev ? same + 1 : 0;
    prev = now;
    if (same >= 3) return true;
  }
  return false;
};

function readSizes() {
  const src = fs.readFileSync(VIEWER, 'utf8');
  const m = src.match(/const sizes = cfg\.sizes \?\? (\[[\s\S]*?\n {2}\]);/);
  if (!m) throw new Error('cannot read the default sizes from viewport-viewer.js');
  return Function(`return ${m[1]}`)();
}

function parseArgs(argv) {
  const out = { config: null, only: null, frames: null, sizes: null, shots: true, contact: true, warmup: true, casesAtOnce: null, lanes: true, rerun: true, staleOk: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--only') out.only = argv[++i].split(',');
    else if (a === '--frames') out.frames = argv[++i].split(',');
    else if (a === '--sizes') out.sizes = argv[++i].split(',');
    else if (a === '--landscape') out.landscape = argv[++i].split(',').filter((key) => key !== 'none');
    else if (a === '--no-shots') out.shots = false;
    else if (a === '--no-contact') out.contact = false;
    else if (a === '--no-warmup') out.warmup = false;
    else if (a === '--cases-at-once') out.casesAtOnce = Number(argv[++i]);
    else if (a === '--static') out.staticDir = argv[++i];
    else if (a === '--reuse') out.reuse = true;
    else if (a === '--fast') out.fast = true;
    else if (a === '--no-lanes') out.lanes = false;
    else if (a === '--no-rerun') out.rerun = false;
    else if (a === '--stale-ok') out.staleOk = true;
    else if (a === '--api') out.api = argv[++i];
    else if (!out.config) out.config = a;
    else throw new Error(`unknown argument ${a}`);
  }
  if (!out.config) throw new Error('usage: node viewport-run.cjs <config.cjs> [--only a,b] [--frames bars,screen] [--sizes 375x667,...|all] [--landscape 390x844,...|all|none] [--no-shots] [--no-contact] [--no-warmup] [--static <built app dir>] [--reuse] [--fast] [--no-lanes] [--cases-at-once N] [--no-rerun] [--stale-ok] [--api live|record|replay]');
  if ('api' in out && !['live', 'record', 'replay'].includes(out.api)) throw new Error(`--api takes live, record or replay, not ${out.api}`);
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const safe = (s) => String(s).replace(/[^\w.-]+/g, '_');
const sha1 = (file) => crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex').slice(0, 12);
const cpuTimes = () => {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    for (const v of Object.values(cpu.times)) total += v;
    idle += cpu.times.idle;
  }
  return { idle, total };
};

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const configPath = path.resolve(args.config);
  const configName = path.basename(configPath).replace(/\.c?js$/, '');
  const cfg = require(configPath);
  const sizes = pickSizes({ viewerSizes: cfg.sizes ? [] : readSizes(), configSizes: cfg.sizes, configLandscape: cfg.landscape, argSizes: args.sizes, argLandscape: args.landscape });
  const modes = args.frames ?? cfg.frames ?? ['bars', 'screen'];
  const frames = modes.flatMap((mode) =>
    sizes.map(([device, W, H, barsH = H, lvh = H]) => ({ key: `${W}x${H}-${mode}`, device, mode, size: `${W}x${H}`, width: W, height: mode === 'screen' ? H : barsH, lvh })),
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

  const assetOrigins = new Set((cfg.assetOrigins ?? []).map((o) => new URL(o).origin));
  const apiMode = args.api ?? cfg.api ?? 'live';
  if (!['live', 'record', 'replay'].includes(apiMode)) throw new Error(`api takes live, record or replay, not ${apiMode}`);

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

  let snap = null;
  try {
    snap = snapshotLib.open({ mode: apiMode, name: configName, origin: apiOrigin ?? cfg.baseUrl, ttlMs: cfg.snapshotTtlMs, dir: cfg.snapshotDir });
  } catch (error) {
    console.error(error.message);
    process.exit(6);
  }

  const { chromium } = cfg.playwright();
  const started = Date.now();
  const cpuStart = cpuTimes();
  const runnerCpuStart = process.cpuUsage();
  let cpuPrev = cpuStart;
  let cpuMax = 0;
  const cpuTimer = setInterval(() => {
    const now = cpuTimes();
    cpuMax = Math.max(cpuMax, 1 - (now.idle - cpuPrev.idle) / Math.max(1, now.total - cpuPrev.total));
    cpuPrev = now;
  }, 1000);
  cpuTimer.unref();

  const browser = await chromium.launch();
  const storageState = typeof cfg.storageState === 'string' ? JSON.parse(fs.readFileSync(cfg.storageState, 'utf8')) : cfg.storageState;
  const caseOf = new WeakMap();
  const cache = new Map();
  const stats = { network: 0, cached: 0, stubbed: 0, overridden: 0, failed: 0, assets: 0, assetsCached: 0, replayed: 0, wsMocked: 0 };
  const stgCap = cfg.stgConcurrency ?? 6;
  const stgBudget = cfg.maxStgRequests ?? 400;
  const stgRate = cfg.stgRate ?? null;
  const retryWindow = cfg.stgRetryWindowMs ?? 60000;
  const pauseMax = cfg.stgPauseMaxMs ?? 30000;
  const outageMax = cfg.stgOutageMs ?? 180000;
  const stg = { inflight: 0, maxInflight: 0, queued: 0, attempts: 0, retries: 0, htmlFirst: 0, pacedMs: 0 };
  const breaker = { open: false, until: 0, streak: 0, probing: 0, probes: 0, apiWaiting: 0, openedAt: 0, outageFrom: 0, lastTrip: 0, opens: 0, openMs: 0 };
  const idleGap = pauseMax + (cfg.timeout ?? 20000) + 5000;
  let closing = false;
  const sent = [];
  const endpoints = new Map();
  const trail = [];
  const at = () => ((Date.now() - started) / 1000).toFixed(1);
  const blocked = [];
  const failures = new Map();
  const apiBad = new WeakMap();
  const routed = new WeakSet();
  const images = new Map();
  const pageStats = { opened: 0, openMs: 0, closeMs: 0 };
  let stopReason = null;
  const waiters = [];
  const acquire = () => {
    if (stg.inflight < stgCap) {
      stg.inflight++;
      stg.maxInflight = Math.max(stg.maxInflight, stg.inflight);
      return Promise.resolve();
    }
    stg.queued++;
    return new Promise((r) => waiters.push(r));
  };
  const release = () => {
    const next = waiters.shift();
    if (next) next();
    else stg.inflight--;
  };
  const extCap = cfg.assetConcurrency ?? 6;
  const ext = { inflight: 0, waiters: [], attempts: 0, bad: 0 };
  const fetchExternal = async (route, pathname) => {
    if (closing || stopReason) throw halt();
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
  const navOf = new WeakMap();
  const markBad = (page, nav) => {
    if (page && navOf.get(page) === nav) apiBad.set(page, (apiBad.get(page) ?? 0) + 1);
  };
  const pageOf = (req) => {
    try {
      return req.frame().page();
    } catch {
      return null;
    }
  };
  const corsHeaders = (req) => {
    const origin = req.headers().origin;
    return origin ? { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true' } : {};
  };
  const closeBreaker = () => {
    if (!breaker.open) return;
    breaker.open = false;
    breaker.probing = 0;
    breaker.streak = 0;
    breaker.openMs += Date.now() - breaker.openedAt;
    trail.push(`${at()} breaker closed`);
  };
  const tripBreaker = (probe) => {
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
    if (now - breaker.outageFrom > outageMax) stopReason ??= `stg outage: answers blocked for over ${outageMax / 1000} s`;
  };
  const passBreaker = async (asset) => {
    if (!asset) breaker.apiWaiting++;
    try {
      for (;;) {
        if (!breaker.open || stopReason || closing) return 0;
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
  const dropProbe = (probe) => {
    if (probe && breaker.probing === probe) breaker.probing = 0;
  };
  const halt = () => new Error(stopReason ?? 'closing');
  const pace = async () => {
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
  const fetchKey = async (route, pathname, { asset = false, external = false } = {}) => {
    if (external) return fetchExternal(route, pathname);
    const e = endpoints.get(pathname) ?? { fetches: 0, attempts: 0, ms: 0 };
    endpoints.set(pathname, e);
    e.fetches++;
    const begun = Date.now();
    for (let attempt = 0; ; ) {
      const probe = await passBreaker(asset);
      let res;
      let body;
      let sentAt = 0;
      try {
        if (stopReason || closing) throw halt();
        await acquire();
        try {
          await pace();
          if (stopReason || closing) throw halt();
          if (breaker.open && !probe) continue;
          if (stg.attempts >= stgBudget) {
            stopReason ??= `stg budget: ${stgBudget} requests`;
            throw new Error('stg budget');
          }
          stg.attempts++;
          e.attempts++;
          sentAt = Date.now();
          res = await route.fetch();
          body = await res.body();
        } finally {
          release();
          if (sentAt) e.ms += Date.now() - sentAt;
        }
      } catch (error) {
        if (sentAt) {
          trail.push(`${at()} ${pathname} a${attempt} error ${String(error.message).split('\n')[0].slice(0, 80)}`);
          if (probe && !asset && !closing) tripBreaker(probe);
        }
        throw error;
      } finally {
        dropProbe(probe);
      }
      const type = res.headers()['content-type'] ?? 'application/json';
      const html = /text\/html/.test(type);
      if (attempt === 0 && html) stg.htmlFirst++;
      trail.push(`${at()} ${pathname} a${attempt}${probe ? ' probe' : ''} ${res.status()}${html ? ' html' : ''} ${Date.now() - sentAt}ms`);
      const transient = html || res.status() >= 500 || res.status() === 429;
      const hit = { status: res.status(), headers: { 'content-type': type }, body, bad: transient || (!asset && res.status() >= 400), transient };
      if (!transient) {
        if (probe && (!asset || !breaker.apiWaiting)) closeBreaker();
        return hit;
      }
      if (asset) {
        if (probe) breaker.until = Math.max(breaker.until, Date.now() + 2000);
        return hit;
      }
      tripBreaker(probe);
      if (Date.now() - begun >= retryWindow) return hit;
      attempt++;
      stg.retries++;
    }
  };
  const badEntries = new Set();
  const shared = (store, key, route, label, options) => {
    if (store.has(key)) return { entry: store.get(key), fresh: false };
    const evict = () => {
      badEntries.delete(evict);
      if (store.get(key) !== entry) return;
      store.delete(key);
      trail.push(`${at()} ${label} evicted`);
    };
    const entry = fetchKey(route, label, options).then(
      (hit) => {
        if (hit.bad) {
          badEntries.add(evict);
          setTimeout(evict, 10000).unref();
        }
        return hit;
      },
      (error) => {
        store.delete(key);
        throw error;
      },
    );
    store.set(key, entry);
    return { entry, fresh: true };
  };
  const replay = (route, req, page, nav, label) => {
    stats.replayed++;
    const hit = snap.get(snap.keyOf(req));
    if (hit) return route.fulfill({ status: hit.status, headers: { ...hit.headers, ...corsHeaders(req) }, body: hit.body });
    stats.failed++;
    markBad(page, nav);
    const key = `MISS ${req.method()} ${label}`;
    failures.set(key, (failures.get(key) ?? 0) + 1);
    return route.fulfill({ status: 504, headers: { 'content-type': 'application/json', ...corsHeaders(req) }, body: '{}' });
  };
  const handleRoute = async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method();
    if (method === 'OPTIONS') return route.fallback();
    const ajax = ['xhr', 'fetch'].includes(req.resourceType());
    const isApi = ajax && (!apiOrigin || url.origin === apiOrigin);
    const page = pageOf(req);
    const nav = page ? navOf.get(page) : undefined;
    const c = page ? caseOf.get(page) : undefined;
    if (isApi) {
      for (const [pattern, body] of Object.entries(c?.respond ?? {})) {
        if (new RegExp(pattern).test(url.pathname)) {
          stats.overridden++;
          return route.fulfill({ status: 200, headers: { 'content-type': 'application/json', ...corsHeaders(req) }, body: JSON.stringify(body) });
        }
      }
    }
    if (!['GET', 'HEAD'].includes(method) && !(isApi && allow.test(url.pathname))) {
      stats.stubbed++;
      blocked.push({ case: c?.name, method, path: url.pathname });
      if (ajax) return route.fulfill({ status: 200, headers: { 'content-type': 'application/json', ...corsHeaders(req) }, body: cfg.stubBody ?? '{}' });
      return route.fulfill({ status: 204, headers: corsHeaders(req), body: '' });
    }
    if (!isApi) return route.fallback();
    routed.add(req);
    if (snap?.mode === 'replay') return replay(route, req, page, nav, url.pathname);
    if (snap?.mode === 'record') snap.want(snap.keyOf(req));
    const { entry, fresh } = shared(cache, `${method} ${req.url()} ${req.postData() ?? ''}`, route, url.pathname);
    if (fresh) stats.network++;
    else stats.cached++;
    try {
      const hit = await entry;
      if (fresh && snap) snap.put(snap.keyOf(req), hit);
      if (hit.bad) {
        stats.failed++;
        markBad(page, nav);
        const label = `${method} ${url.pathname} ${hit.status}`;
        failures.set(label, (failures.get(label) ?? 0) + 1);
      }
      return route.fulfill({ status: hit.status, headers: { ...hit.headers, ...corsHeaders(req) }, body: hit.body });
    } catch {
      stats.failed++;
      markBad(page, nav);
      return route.abort();
    }
  };
  const handle = (route) => handleRoute(route).catch(() => {});
  const assetCache = new Map();
  const handleAsset = async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const page = pageOf(req);
    const nav = page ? navOf.get(page) : undefined;
    if (req.method() !== 'GET') {
      stats.stubbed++;
      blocked.push({ case: page ? caseOf.get(page)?.name : undefined, method: req.method(), path: url.pathname });
      return route.fulfill({ status: 204, headers: corsHeaders(req), body: '' });
    }
    const label = url.pathname.replace(/[^/]*$/, '*');
    if (snap?.mode === 'replay') return replay(route, req, page, nav, label);
    if (snap?.mode === 'record') snap.want(snap.keyOf(req));
    const { entry, fresh } = shared(assetCache, req.url(), route, label, { asset: true, external: url.origin !== apiOrigin });
    if (fresh) stats.assets++;
    else stats.assetsCached++;
    try {
      const hit = await entry;
      if (fresh && snap) snap.put(snap.keyOf(req), hit);
      if (hit.bad) {
        markBad(page, nav);
        const key = `GET ${label} ${hit.status}`;
        failures.set(key, (failures.get(key) ?? 0) + 1);
      }
      return route.fulfill({ status: hit.status, headers: { ...hit.headers, ...corsHeaders(req) }, body: hit.body });
    } catch {
      markBad(page, nav);
      return route.abort();
    }
  };
  const asset = (route) => handleAsset(route).catch(() => {});

  const staticFiles = new Map();
  const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json' };
  const serveStatic = async (route) => {
    const pathname = decodeURIComponent(new URL(route.request().url()).pathname);
    const root = path.resolve(staticDir);
    let file = path.resolve(root, `.${pathname}`);
    if (!file.startsWith(root) || !fs.existsSync(file) || !fs.statSync(file).isFile()) file = path.join(root, 'index.html');
    if (!staticFiles.has(file)) staticFiles.set(file, fs.readFileSync(file));
    return route.fulfill({ status: 200, headers: { 'content-type': mime[path.extname(file)] ?? 'application/octet-stream' }, body: staticFiles.get(file) });
  };
  const baseOrigin = new URL(cfg.baseUrl).origin;

  const measureSrc = cfg.measureScript ? fs.readFileSync(cfg.measureScript, 'utf8') : null;
  const makeContext = async (f) => {
    const context = await browser.newContext({ storageState, viewport: { width: f.width, height: f.height }, deviceScaleFactor: cfg.scale ?? 1 });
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
    if (staticDir) await context.route((u) => u.origin === baseOrigin, (route) => serveStatic(route).catch(() => route.abort().catch(() => {})));
    if (apiOrigin) await context.route((u) => u.origin === apiOrigin && !u.pathname.startsWith('/api/'), asset);
    if (assetOrigins.size) await context.route((u) => assetOrigins.has(u.origin), asset);
    await context.route(apiPattern, handle);
    await context.routeWebSocket(/^wss?:\/\//, () => {
      stats.wsMocked++;
    });
    return context;
  };
  const slots = await Promise.all(Array.from({ length: lanes ? 1 : Math.max(1, casesAtOnce) }, () => Promise.all(frames.map(makeContext))));

  const results = [];
  const quietTypes = cfg.quietTypes ?? ['document', 'script', 'stylesheet', 'xhr', 'fetch'];
  const quietIgnore = cfg.quietIgnore ?? /__uno\.css|\/@vite\/client/;
  const activity = new WeakMap();
  const track = (p) => {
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
  const waits = { preWait: 600, settle: 400, afterClickMs: 300, reuseWait: 200, idle: 500, ...(args.fast ? { preWait: 200, settle: 150, afterClickMs: 100, reuseWait: 100, idle: 300 } : {}), ...cfg.waits };
  const stepTimeout = cfg.stepTimeout ?? 15000;
  const quiet = async (p, { idle = waits.idle, timeout = 8000 } = {}) => {
    const state = activity.get(p);
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (!state.inflight.size && Date.now() - state.last >= idle) return true;
      await sleep(100);
    }
    return [...state.inflight];
  };
  const openSelector = cfg.openSelector ?? '.v-overlay--active > .v-overlay__content, .v-navigation-drawer--active';
  const gate = async (p, ms, { imgs = true } = {}) => {
    const state = activity.get(p);
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (!state.inflight.size && Date.now() - state.last >= 150 && (await p.evaluate(STABLE, { sel: openSelector, imgs }))) return true;
      await sleep(50);
    }
    return false;
  };

  const runStep = async (p, step, { reused = false, row }) => {
    const [kind, a, b] = step;
    if (kind === 'wait') return sleep(a);
    if (kind === 'idle') {
      if (!(await gate(p, a ?? 3000, { imgs: false }))) row.gateTimeout = true;
      return;
    }
    if (kind === 'overlayReady') {
      if (!(await gate(p, a ?? 3000))) row.gateTimeout = true;
      return;
    }
    if (kind === 'gone') {
      await p.waitForFunction((s) => !window.__vpRun.find(s), a, { polling: 50, timeout: b ?? 3000 }).catch(() => {});
      return;
    }
    if (kind === 'clickAll') {
      const n = await p.evaluate(
        async ([selector, count, timeout]) => {
          const h = window.__vpRun;
          await h.waitFor(selector, null, timeout);
          const els = [...document.querySelectorAll(selector)].filter(h.visible).slice(0, count ?? Infinity);
          for (const el of els) {
            el.click();
            await new Promise((r) => setTimeout(r, 150));
          }
          return els.length;
        },
        [a, b, stepTimeout],
      );
      if (b && n < b) throw new Error(`clickAll ${a}: ${n} of ${b}`);
      await sleep(cfg.afterClickMs ?? waits.afterClickMs);
      await quiet(p, { timeout: 5000 });
      return;
    }
    if (kind === 'state') {
      const end = Date.now() + 8000;
      while (!(await p.evaluate(([k, v]) => window.__vpRun.setState(k, v), [a, b]))) {
        if (Date.now() > end) throw new Error(`state ${a} not found`);
        await sleep(200);
      }
      return;
    }
    const clicked = await p.evaluate(
      async ([kind, a, b, textTimeout, timeout]) => {
        const h = window.__vpRun;
        if (kind === 'tab') {
          const el = await h.waitFor('[role="tab"]', a, timeout);
          if (!el) return `tab ${a} not found`;
          if (el.getAttribute('aria-selected') !== 'true') el.click();
          return null;
        }
        const el = await h.waitFor(a, kind === 'text' ? b : null, kind === 'text' ? textTimeout : timeout);
        if (!el) return kind === 'text' ? null : `not found: ${a}`;
        el.click();
        return null;
      },
      [kind, a, b, reused ? 300 : 5000, stepTimeout],
    );
    if (clicked) throw new Error(clicked);
    await sleep(cfg.afterClickMs ?? waits.afterClickMs);
    await quiet(p, { timeout: 5000 });
  };

  const openCount = (p) => p.evaluate((sel) => [...document.querySelectorAll(sel)].filter((e) => e.getBoundingClientRect().height > 0).length, openSelector);
  const closeAll = async (p, base) => {
    let n = await openCount(p);
    const end = Date.now() + 2000;
    while (n > base && Date.now() < end) {
      await p.keyboard.press('Escape');
      const stepEnd = Date.now() + 500;
      let m = n;
      while (m === n && Date.now() < stepEnd) {
        await sleep(50);
        m = await openCount(p);
      }
      n = m;
    }
    if (n !== base) return false;
    await p.evaluate(() => {
      document.activeElement?.blur?.();
      window.scrollTo(0, 0);
    });
    await quiet(p, { timeout: 3000 });
    return true;
  };
  const solo = (c) => c.reuse === false || !c.steps?.length || !!c.respond;
  const dirty = (c) => c.dirty ?? (c.steps ?? []).some(([kind]) => ['tab', 'state', 'clickAll'].includes(kind));
  const fits = (c, f) => !c.frames || c.frames(f);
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

  const openPage = async (holder, context) => {
    const t0 = Date.now();
    holder.p = await context.newPage();
    track(holder.p);
    holder.openMs = Date.now() - t0;
    pageStats.opened++;
    pageStats.openMs += holder.openMs;
  };
  const closePage = async (holder) => {
    if (!holder.p) return;
    const t0 = Date.now();
    await holder.p.close().catch(() => {});
    pageStats.closeMs += Date.now() - t0;
    holder.p = null;
  };
  const recent = [];
  const unsure = (r) => !!(r.apiBad || r.apiPending?.length || r.pendingApi || r.gateTimeout || r.readyMiss || r.crashed);
  const apiHole = (r) => !!(r.apiBad || r.apiPending?.length || r.pendingApi);
  const ready = cfg.ready ?? '#app > *';
  const waitReady = async (p, sel, badFrom = apiBad.get(p) ?? 0) => {
    let end = Date.now() + 30000;
    const hardEnd = end + 120000;
    for (;;) {
      const ok = await p.evaluate(([s, login]) => !!document.querySelector(s) || (login != null && location.pathname === login), [sel, cfg.loginPath ?? null]).catch(() => false);
      if (ok) return true;
      if (activity.get(p).crashed) throw new Error('page crashed');
      if ((apiBad.get(p) ?? 0) > badFrom && ![...activity.get(p).inflight].some((q) => routed.has(q))) return false;
      if (breaker.open && breaker.apiWaiting && end < hardEnd) end += 50;
      if (Date.now() > end) throw new Error(`ready timeout: ${sel}`);
      await sleep(50);
    }
  };
  const loggedOut = (p) => !!cfg.loginPath && new URL(p.url()).pathname === cfg.loginPath;

  const runCases = async (holder, f, context, list, sink) => {
    let loaded = false;
    let base = 0;
    for (const c of list) {
      if (stopReason) break;
      if (!holder.p || holder.p.isClosed() || activity.get(holder.p).crashed) {
        await closePage(holder);
        await openPage(holder, context);
        loaded = false;
      }
      const p = holder.p;
      const state = activity.get(p);
      caseOf.set(p, c);
      const row = { case: c.name, frame: f.key, device: f.device, mode: f.mode, size: f.size, viewport: `${f.width}x${f.height}`, t: {} };
      if (holder.openMs != null) {
        row.t.open = holder.openMs;
        holder.openMs = null;
      }
      const errorsFrom = state.errors.length;
      let badFrom = apiBad.get(p) ?? 0;
      let last = Date.now();
      const mark = (phase) => {
        const now = Date.now();
        row.t[phase] = now - last;
        last = now;
      };
      try {
        const reused = loaded && (await closeAll(p, base));
        if (loaded) row.reused = reused;
        if (reused) {
          mark('close');
          await sleep(waits.reuseWait);
        } else {
          if (loaded) mark('close');
          state.inflight.clear();
          state.last = Date.now();
          navOf.set(p, (navOf.get(p) ?? 0) + 1);
          badFrom = apiBad.get(p) ?? 0;
          await p.goto(cfg.baseUrl + c.path, { waitUntil: 'domcontentloaded' });
          mark('goto');
          if (!(await waitReady(p, c.ready ?? ready, badFrom))) throw new Error('api failed before the page was ready');
          if (loggedOut(p)) throw new Error('not logged in');
          state.last = Date.now();
          mark('ready');
          const when = cfg.readyWhen?.[c.path];
          if (when) {
            if (!(await p.waitForFunction(when, null, { timeout: 5000 }).then(() => true, () => false))) row.readyMiss = true;
            mark('readyWhen');
          }
          const settled = await quiet(p);
          if (settled !== true) {
            row.pending = settled.map((q) => new URL(q.url()).pathname);
            if (settled.some((q) => routed.has(q))) row.pendingApi = true;
          }
          mark('idle');
          await sleep(c.preWait ?? cfg.preWait ?? waits.preWait);
        }
        mark('preWait');
        loaded = false;
        base = await openCount(p);
        let firstClick = true;
        for (const step of c.steps ?? []) {
          if (firstClick && step[0] === 'click') {
            base = await openCount(p);
            firstClick = false;
          }
          await runStep(p, step, { reused, row });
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
        else if (!(await gate(p, cfg.gateMs ?? 2000))) row.gateTimeout = true;
        mark('settle');
        const apiPending = [...state.inflight].filter((q) => routed.has(q)).map((q) => new URL(q.url()).pathname);
        if (apiPending.length) row.apiPending = apiPending;
        row.measure = cfg.measure ? await p.evaluate(cfg.measure) : null;
        const layout = await p.evaluate(
          (lvh) => ({ hScroll: document.documentElement.scrollWidth - document.documentElement.clientWidth, vh: window.__vpRun.vhRisk(lvh).filter((x) => x.overflowOnPhone > 0) }),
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
        loaded = !dirty(c);
      } catch (error) {
        row.error = String(error.message).split('\n')[0].slice(0, 200);
        row.pageErrors = [...new Set(state.errors.slice(errorsFrom))].slice(0, 5);
        if ([...state.inflight].some((q) => routed.has(q))) row.pendingApi = true;
        loaded = false;
        if (args.shots && !p.isClosed()) {
          const dir = path.join(out, 'shots', safe(c.name));
          fs.mkdirSync(dir, { recursive: true });
          await p.screenshot({ path: path.join(dir, `${f.key}-error.png`) }).catch(() => {});
        }
        if (state.crashed) row.crashed = true;
        if (p.isClosed() || state.crashed || /crash|closed|Target/i.test(row.error)) await closePage(holder);
        if (row.error === 'not logged in') stopReason ??= 'not logged in';
      }
      if ((apiBad.get(p) ?? 0) > badFrom) row.apiBad = true;
      recent.push(!!row.error && !apiHole(row));
      if (recent.length > 28) recent.shift();
      if (recent.filter(Boolean).length >= 14) stopReason ??= 'tripwire: 14 of the last 28 rows failed without an API cause';
      sink(row);
    }
  };

  const report = (group, secs, rows) => {
    for (const c of group) {
      const mine = rows.filter((r) => r.case === c.name);
      const tally = (k) => mine.filter((r) => (k === 'error' ? r.error : r.note === k)).length;
      const shared = group.length > 1 ? ` (${group.length} cases on one load, reused ${mine.filter((r) => r.reused).length})` : '';
      const n = mine.filter(unsure).length;
      console.log(`${c.name}: ${mine.length} frames in ${secs.toFixed(1)} s${shared}, open ${tally('open')}, not-open ${tally('NOT-OPEN')}, error ${tally('error')}${n ? `, unsure ${n}` : ''}`);
    }
  };

  if (args.warmup && (cfg.warmup ?? !staticDir)) {
    const t0 = Date.now();
    const paths = [...new Set(cases.map((c) => c.path))];
    const warmQueue = paths.slice();
    await Promise.all(
      Array.from({ length: Math.min(4, paths.length) }, async () => {
        const holder = {};
        await openPage(holder, slots[0][0]);
        while (warmQueue.length) {
          const target = warmQueue.shift();
          await holder.p.goto(cfg.baseUrl + target, { waitUntil: 'domcontentloaded' }).catch(() => {});
          await holder.p.waitForSelector(ready, { state: 'attached', timeout: 60000 }).catch(() => {});
          await quiet(holder.p, { timeout: 30000 });
        }
        await closePage(holder);
      }),
    );
    console.log(`warm-up: ${paths.length} paths in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }

  if (cfg.loginPath && cases.length) {
    const t0 = Date.now();
    const holder = {};
    await openPage(holder, slots[0][0]);
    await holder.p.goto(cfg.baseUrl + (cfg.probePath ?? cases[0].path), { waitUntil: 'domcontentloaded' });
    const probe = await waitReady(holder.p, ready, 0).then((ok) => (ok ? 'ready' : 'api failed'), () => 'timeout');
    const expired = loggedOut(holder.p);
    await closePage(holder);
    if (expired) {
      closing = true;
      await browser.close();
      console.error('not logged in: refresh the storage state, then rerun');
      process.exit(3);
    }
    console.log(`login probe: ${probe} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }

  const mainStart = Date.now();
  if (lanes) {
    const contexts = slots[0];
    const span = groups.map(() => ({ left: frames.length, start: null, end: 0, rows: [] }));
    const finish = (gi, t0, t1, rows = []) => {
      const s = span[gi];
      s.rows.push(...rows);
      if (t0 != null) {
        s.start = s.start == null ? t0 : Math.min(s.start, t0);
        s.end = Math.max(s.end, t1);
      }
      if (--s.left === 0) report(groups[gi], s.start == null ? 0 : (s.end - s.start) / 1000, s.rows);
    };
    await Promise.all(
      frames.map(async (f, i) => {
        const holder = { p: null, openMs: null };
        for (const [gi, g] of groups.entries()) {
          const mine = g.filter((c) => fits(c, f));
          if (!mine.length || stopReason) {
            finish(gi);
            continue;
          }
          const t0 = Date.now();
          const rows = [];
          await runCases(holder, f, contexts[i], mine, (row) => {
            rows.push(row);
            results.push(row);
          });
          finish(gi, t0, Date.now(), rows);
        }
        await closePage(holder);
      }),
    );
  } else {
    const queue = groups.slice();
    await Promise.all(
      slots.map(async (contexts) => {
        while (queue.length && !stopReason) {
          const g = queue.shift();
          const t0 = Date.now();
          const rows = [];
          await Promise.all(
            frames.map(async (f, i) => {
              const mine = g.filter((c) => fits(c, f));
              if (!mine.length) return;
              const holder = { p: null, openMs: null };
              await runCases(holder, f, contexts[i], mine, (row) => {
                rows.push(row);
                results.push(row);
              });
              await closePage(holder);
            }),
          );
          report(g, (Date.now() - t0) / 1000, rows);
        }
      }),
    );
  }
  const mainS = (Date.now() - mainStart) / 1000;

  const rerun = { rows: 0, s: 0, stillUnsure: 0 };
  if (args.rerun && !stopReason) {
    const redo = results.filter(unsure);
    if (redo.length) {
      const t0 = Date.now();
      for (const evict of [...badEntries]) evict();
      const byFrame = new Map();
      for (const r of redo) {
        const i = frames.findIndex((f) => f.key === r.frame);
        if (!byFrame.has(i)) byFrame.set(i, []);
        byFrame.get(i).push(cases.find((c) => c.name === r.case));
      }
      await Promise.all(
        [...byFrame].map(async ([i, list]) => {
          const holder = { p: null, openMs: null };
          for (const c of list) {
            await runCases(holder, frames[i], slots[0][i], [c], (row) => {
              row.rerun = true;
              const at = results.findIndex((r) => r.case === row.case && r.frame === row.frame);
              if (at < 0) results.push(row);
              else if (!row.error || results[at].error) results[at] = row;
              else results[at].rerunError = row.error;
            });
          }
          await closePage(holder);
        }),
      );
      rerun.rows = redo.length;
      rerun.s = Number(((Date.now() - t0) / 1000).toFixed(1));
      rerun.stillUnsure = results.filter((r) => (r.rerun || r.rerunError) && unsure(r)).length;
      rerun.keptOriginal = results.filter((r) => r.rerunError).length;
      console.log(`rerun: ${rerun.rows} unsure rows in ${rerun.s} s, still unsure ${rerun.stillUnsure}`);
    }
  }
  const browserVersion = browser.version();
  closing = true;
  const order = new Map(cases.map((c, i) => [c.name, i]));
  const frameOrder = new Map(frames.map((f, i) => [f.key, i]));
  const sortKey = (r) => order.get(r.case) * 1000 + frameOrder.get(r.frame);
  results.sort((x, y) => sortKey(x) - sortKey(y));
  let contact = null;
  if (args.shots && args.contact && cfg.contact !== false) {
    const t0 = Date.now();
    contact = await contactLib
      .write({ browser, out, title: cfg.contactTitle ?? configName, cases, frames, rows: results, scale: cfg.contactScale, problemsOf: cfg.problems, unsure })
      .then(
        (made) => ({ html: made.html, sheet: made.sheet, images: made.images.length, ...made.count, s: Number(((Date.now() - t0) / 1000).toFixed(1)) }),
        (error) => ({ error: String(error.message).split('\n')[0].slice(0, 200) }),
      );
    console.log(contact.error ? `contact sheet failed: ${contact.error}` : `contact sheet: ${contact.images} cases in ${contact.s} s, ${contact.sheet ?? contact.html}`);
  }
  await browser.close();
  clearInterval(cpuTimer);
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 1));
  fs.writeFileSync(path.join(out, 'stg-trail.txt'), trail.join('\n') + '\n');
  fs.writeFileSync(
    path.join(out, 'summary.txt'),
    results.map((r) => (cfg.summarize ? cfg.summarize(r) : `${r.case} ${r.frame} ${r.error ?? r.note ?? ''}`)).join('\n') + '\n',
  );
  let snapNote = null;
  if (snap?.mode === 'record') {
    const missing = snap.missing();
    if (stopReason) snapNote = `not saved: the run stopped (${stopReason})`;
    else if (args.only || args.sizes || args.frames) snapNote = 'not saved: --only, --sizes or --frames recorded only part of the audit';
    else if (missing.length) snapNote = `not saved: ${missing.length} requests have no recorded answer (${missing.slice(0, 3).map((k) => k.split(' ').slice(0, 2).join(' ')).join(', ')})`;
    else {
      try {
        snap.save();
        snapNote = 'saved';
      } catch (error) {
        snapNote = `save failed: ${error.message}`;
      }
    }
  }
  const cpuEnd = cpuTimes();
  const runnerCpu = process.cpuUsage(runnerCpuStart);
  const top = [...endpoints]
    .sort((x, y) => y[1].ms - x[1].ms)
    .slice(0, 10)
    .map(([p, e]) => `${p} ${e.fetches}/${e.attempts} ${e.ms}ms`);
  const summary = {
    cases: cases.length,
    groups: groups.length,
    reuse: !!(args.reuse || cfg.reuse),
    fast: !!args.fast,
    lanes,
    frames: frames.length,
    captures: results.length,
    errors: results.filter((r) => r.error).length,
    notOpen: results.filter((r) => r.note === 'NOT-OPEN').length,
    apiUnsure: results.filter(unsure).length,
    gateTimeout: results.filter((r) => r.gateTimeout).length,
    readyMiss: results.filter((r) => r.readyMiss).length,
    totalS: ((Date.now() - started) / 1000).toFixed(1),
    mainS: mainS.toFixed(1),
    rerun,
    stopped: stopReason,
    api: stats,
    stg: { ...stg, cap: stgCap, budget: stgBudget, rate: stgRate, breaker: { opens: breaker.opens, probes: breaker.probes, openS: Number(((breaker.openMs + (breaker.open ? Date.now() - breaker.openedAt : 0)) / 1000).toFixed(1)) }, top },
    external: { cap: extCap, attempts: ext.attempts, bad: ext.bad },
    pages: pageStats,
    cpu: { avgBusy: Number((1 - (cpuEnd.idle - cpuStart.idle) / Math.max(1, cpuEnd.total - cpuStart.total)).toFixed(2)), maxBusy: Number(cpuMax.toFixed(2)), runnerS: Number(((runnerCpu.user + runnerCpu.system) / 1e6).toFixed(1)) },
    browser: browserVersion,
    images: Object.fromEntries([...images].sort((x, y) => y[1] - x[1])),
    sha: { runner: sha1(__filename), config: sha1(configPath), dist: staticDir ? sha1(path.join(staticDir, 'index.html')) : null },
    stamp: stamp ? { head: stamp.head.slice(0, 9), mode: stamp.mode } : null,
    snapshot: snap ? { ...snap.summary(), note: snapNote } : { mode: 'live' },
    contact,
    failures: Object.fromEntries(failures),
    blocked: [...new Set(blocked.map((b) => `${b.method} ${b.path}`))],
    out,
  };
  console.log(JSON.stringify(summary));
  if (stopReason) process.exitCode = stopReason === 'not logged in' ? 3 : 4;
  else if (Object.keys(summary.snapshot.misses ?? {}).length || (snapNote && snapNote !== 'saved')) process.exitCode = 6;
}

main().catch((e) => {
  console.error(e.stack || e.message);
  process.exit(1);
});
