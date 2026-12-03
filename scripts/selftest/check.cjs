const fs = require('fs');
const path = require('path');

const [dir, tag, code, wall] = process.argv.slice(2);
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
const last = read(path.join(dir, `log-${tag}.txt`))
  .trim()
  .split('\n')
  .filter((l) => l.startsWith('{'))
  .pop();
const s = last ? JSON.parse(last) : null;
const server = read(path.join(dir, `server-${tag}.json`));
const srv = server ? JSON.parse(server) : null;
const trail = read(path.join(dir, `out-${tag}`, 'stg-trail.txt'));
const exit = Number(code);
const probes = trail
  .split('\n')
  .filter((l) => / a\d+ probe /.test(l))
  .map((l) => parseFloat(l));

const common = [
  ['summary printed', !!s],
  ['no WebSocket reached the server', !srv || srv.wsUpgrades === 0],
  ['no write reached the server', !srv || srv.posts === 0],
  ['WebSockets mocked', !s || s.api.wsMocked > 0],
];
const live = (s) => [
  ['exit 0', exit === 0],
  ['0 errors', s?.errors === 0],
  ['0 still unsure', !s?.rerun?.stillUnsure],
];
const expectations = {
  ok: () => [
    ...live(s),
    ['each URL fetched once', !!srv && Object.values(srv.paths).every((n) => n === 1)],
    ['external asset fetched outside the STG budget', s?.external?.attempts >= 2 && !!srv?.paths['/img/ext.png']],
    ['404 images do not mark rows', s?.apiUnsure === 0 && !!srv?.paths['/img/missing.png']],
    [
      'contact sheet written for 3 cases',
      s?.contact?.images === 3 &&
        s.contact.ok === 12 &&
        !s.contact.ng &&
        fs.existsSync(s.contact.sheet ?? '') &&
        fs.existsSync(path.join(dir, `out-${tag}`, 'contact', 'c1.png')),
    ],
  ],
  record: () => [...live(s), ['snapshot saved', s?.snapshot?.note === 'saved']],
  replay: () => [...live(s), ['0 STG attempts', s?.stg?.attempts === 0], ['0 misses', !Object.keys(s?.snapshot?.misses ?? {}).length]],
  partial: () => [
    ['exit 6', exit === 6],
    ['snapshot not saved', /^not saved/.test(s?.snapshot?.note ?? '')],
  ],
  flaky: () => [...live(s), ['breaker opened', s?.stg?.breaker?.opens >= 1]],
  flakyimg: () => [...live(s), ['breaker closed again', /breaker closed/.test(trail)]],
  recimg: () => [...live(s), ['snapshot saved', s?.snapshot?.note === 'saved']],
  replayimg: () => [...live(s), ['0 STG attempts', s?.stg?.attempts === 0], ['0 misses', !Object.keys(s?.snapshot?.misses ?? {}).length]],
  down: () => [
    ['exit 4', exit === 4],
    ['stopped as outage', /^stg outage/.test(s?.stopped ?? '')],
    ['exited within 60 s', Number(wall) < 60],
    ['probes at least 1.5 s apart', probes.length > 1 && probes.every((t, i) => i === 0 || t - probes[i - 1] >= 1.5)],
  ],
  downimg: () => [
    ['exit 4', exit === 4],
    ['stopped as outage', /^stg outage/.test(s?.stopped ?? '')],
    ['exited within 60 s', Number(wall) < 60],
    ['an asset probe met a block', /\/img\/\* a\d+ probe 200 html/.test(trail)],
  ],
};
const checks = [...common, ...(expectations[tag]?.() ?? [['known scenario', false]])];
const failed = checks.filter(([, ok]) => !ok).map(([name]) => name);
console.log(`${failed.length ? 'FAIL' : 'PASS'} ${tag} (exit ${exit}, ${wall} s)${failed.length ? `: ${failed.join(', ')}` : ''}`);
process.exitCode = failed.length ? 1 : 0;
