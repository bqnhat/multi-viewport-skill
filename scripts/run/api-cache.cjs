const { fetchKey } = require('./traffic.cjs');

const markBad = (run, page, nav) => {
  const { navOf, apiBad } = run;
  if (page && navOf.get(page) === nav) apiBad.set(page, (apiBad.get(page) ?? 0) + 1);
};
const corsHeaders = (req) => {
  const origin = req.headers().origin;
  return origin ? { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true' } : {};
};
const shared = (run, store, key, route, label, options) => {
  const { badEntries, trail, at } = run;
  if (store.has(key)) return { entry: store.get(key), fresh: false };
  const evict = () => {
    badEntries.delete(evict);
    if (store.get(key) !== entry) return;
    store.delete(key);
    trail.push(`${at()} ${label} evicted`);
  };
  const entry = fetchKey(run, route, label, options).then(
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
const replay = (run, route, req, page, nav, label) => {
  const { stats, snap, failures } = run;
  stats.replayed++;
  const hit = snap.get(snap.keyOf(req));
  if (hit) return route.fulfill({ status: hit.status, headers: { ...hit.headers, ...corsHeaders(req) }, body: hit.body });
  stats.failed++;
  markBad(run, page, nav);
  const key = `MISS ${req.method()} ${label}`;
  failures.set(key, (failures.get(key) ?? 0) + 1);
  return route.fulfill({ status: 504, headers: { 'content-type': 'application/json', ...corsHeaders(req) }, body: '{}' });
};

module.exports = { markBad, corsHeaders, shared, replay };
