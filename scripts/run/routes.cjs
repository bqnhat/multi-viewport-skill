const { markBad, corsHeaders, shared, replay } = require('./api-cache.cjs');

const pageOf = (req) => {
  try {
    return req.frame().page();
  } catch {
    return null;
  }
};
const answerBlocked = (run, route, req, { c, ajax, method, url }) => {
  const { cfg, stats, blocked } = run;
  stats.stubbed++;
  blocked.push({ case: c?.name, method, path: url.pathname });
  if (ajax)
    return route.fulfill({ status: 200, headers: { 'content-type': 'application/json', ...corsHeaders(req) }, body: cfg.stubBody ?? '{}' });
  return route.fulfill({ status: 204, headers: corsHeaders(req), body: '' });
};
const answerApi = async (run, route, req, { page, nav, method, url }) => {
  const { snap, cache, stats, failures } = run;
  if (snap?.mode === 'replay') return replay(run, route, req, page, nav, url.pathname);
  if (snap?.mode === 'record') snap.want(snap.keyOf(req));
  const { entry, fresh } = shared(run, cache, `${method} ${req.url()} ${req.postData() ?? ''}`, route, url.pathname);
  if (fresh) stats.network++;
  else stats.cached++;
  try {
    const hit = await entry;
    if (fresh && snap) snap.put(snap.keyOf(req), hit);
    if (hit.bad) {
      stats.failed++;
      markBad(run, page, nav);
      const label = `${method} ${url.pathname} ${hit.status}`;
      failures.set(label, (failures.get(label) ?? 0) + 1);
    }
    return route.fulfill({ status: hit.status, headers: { ...hit.headers, ...corsHeaders(req) }, body: hit.body });
  } catch {
    stats.failed++;
    markBad(run, page, nav);
    return route.abort();
  }
};
const handleRoute = async (run, route) => {
  const { stats, apiOrigin, allow, navOf, caseOf, routed } = run;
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
        return route.fulfill({
          status: 200,
          headers: { 'content-type': 'application/json', ...corsHeaders(req) },
          body: JSON.stringify(body),
        });
      }
    }
  }
  if (!['GET', 'HEAD'].includes(method) && !(isApi && allow.test(url.pathname)))
    return answerBlocked(run, route, req, { c, ajax, method, url });
  if (!isApi) return route.fallback();
  routed.add(req);
  return answerApi(run, route, req, { page, nav, method, url });
};
const handleAsset = async (run, route) => {
  const { snap, stats, blocked, failures, apiOrigin, navOf, caseOf, assetCache } = run;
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
  if (snap?.mode === 'replay') return replay(run, route, req, page, nav, label);
  if (snap?.mode === 'record') snap.want(snap.keyOf(req));
  const { entry, fresh } = shared(run, assetCache, req.url(), route, label, { asset: true, external: url.origin !== apiOrigin });
  if (fresh) stats.assets++;
  else stats.assetsCached++;
  try {
    const hit = await entry;
    if (fresh && snap) snap.put(snap.keyOf(req), hit);
    if (hit.bad) {
      markBad(run, page, nav);
      const key = `GET ${label} ${hit.status}`;
      failures.set(key, (failures.get(key) ?? 0) + 1);
    }
    return route.fulfill({ status: hit.status, headers: { ...hit.headers, ...corsHeaders(req) }, body: hit.body });
  } catch {
    markBad(run, page, nav);
    return route.abort();
  }
};
const handle = (run) => (route) => handleRoute(run, route).catch(() => {});
const asset = (run) => (route) => handleAsset(run, route).catch(() => {});

module.exports = { handle, asset };
