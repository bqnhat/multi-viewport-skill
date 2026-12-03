const path = require('path');
const { PORT, SHARED, sleep, boot, start } = require('./env.cjs');
const { frames } = require('./readers.cjs');

const openViewer = async ({ out, page, read, server }) => {
  await page.goto(`http://localhost:${PORT}/node_modules/vp-viewer/index.htm`);
  const first = await page.evaluate(start, { hook: read('write-block-hook.txt'), viewer: read('viewport-viewer.txt'), boot });
  await sleep(300);
  const cells = await page.evaluate(frames);
  const state = await page.evaluate(() => window.__vpViewer.state());
  const s1 = server();
  await page.screenshot({ path: path.join(out, 'grid.png') });
  return { first, cells, state, s1 };
};

const xhrChecks = ({ check, counts, all }, { first, cells, state, s1 }) => {
  check(
    'viewer started in grid view with the hook on',
    first.installed && state.view === 'grid' && state.hook && !state.late,
    JSON.stringify({ installed: first.installed, view: state.view, hook: state.hook, late: state.late }),
  );
  check(
    '3 frames loaded and the scenario ran in each',
    state.cells.length === 3 && state.cells.every((c) => c.loaded && c.hook && c.note === 'open'),
    JSON.stringify(state.cells),
  );
  check('each shared API call reached the server once for 3 frames', all(counts(SHARED), 1), JSON.stringify(s1.paths));
  check(
    'the blocked write never reached the server',
    !s1.paths['/api/update-thing'] && cells.every((c) => c.blocked.includes('POST /api/update-thing')),
    JSON.stringify(cells.map((c) => c.blocked)),
  );
  check(
    'every frame got the same XHR answers',
    cells.every(
      (c) =>
        c.app.a.status === 200 &&
        c.app.a.state === 4 &&
        c.app.a.text === cells[0].app.a.text &&
        c.app.list.text === cells[0].app.list.text &&
        c.app.empty.status === 200 &&
        c.app.empty.text === cells[0].app.empty.text &&
        c.app.a.url === 'http://127.0.0.1:4598/api/get-a',
    ),
    JSON.stringify(cells.map((c) => c.app.a)),
  );
  check(
    'the hook patch ran once in every frame',
    cells.every((c) => JSON.parse(c.app.a.text).patched === 1),
    cells.map((c) => c.app.a.text).join(' '),
  );
  check(
    'a json XHR answers an object in every frame',
    cells.every((c) => c.app.json.status === 200 && c.app.json.response?.v === '/api/get-json'.length),
    JSON.stringify(cells.map((c) => c.app.json)),
  );
};

const fetchAndSocketChecks = ({ check, counts, all }, { cells, state, s1 }) => {
  check(
    'every frame got the same fetch answers',
    cells.every(
      (c) =>
        c.app.b.status === 200 &&
        c.app.b.body.v === '/api/get-b'.length &&
        c.app.b.url === 'http://127.0.0.1:4598/api/get-b?x=1' &&
        c.app.c.body.v === '/api/search-c'.length,
    ),
    JSON.stringify(cells.map((c) => [c.app.b, c.app.c])),
  );
  check(
    'reused answers keep a date header',
    cells.every((c) => !Number.isNaN(Date.parse(c.app.a.date)) && /json/.test(c.app.a.type)),
    JSON.stringify(cells.map((c) => [c.app.a.date, c.app.a.type])),
  );
  check(
    'download-* is not shared and is reported',
    s1.paths['/api/download-file'] === 3 && state.share.passed['GET /api/download-file'] === 3,
    JSON.stringify(state.share.passed),
  );
  check(
    'the share report counts 6 calls sent once',
    state.share.calls === 6 && state.share.sent === 6 && state.share.reused === 12 && !state.share.repeated.length,
    JSON.stringify(state.share),
  );
  check(
    'one WebSocket for 3 frames',
    s1.wsUpgrades === 1 && state.share.sockets.real === 1 && state.share.sockets.attached === 3,
    JSON.stringify({ upgrades: s1.wsUpgrades, sockets: state.share.sockets }),
  );
  check(
    'every frame received the socket message',
    cells.every((c) => c.ws === 'hello' && c.app.wsOpen),
    JSON.stringify(cells.map((c) => c.ws)),
  );
  check('only one frame sends on the socket', s1.wsMessages === 1, `wsMessages ${s1.wsMessages}`);
  check(
    'each image reached the server once',
    all(counts(['/img/p.png', '/img/q.png']), 1) && cells.every((c) => c.images.every((w) => w > 0)),
    JSON.stringify(counts(['/img/p.png', '/img/q.png'])),
  );
};

const sharedTraffic = async (t) => {
  const seen = await openViewer(t);
  xhrChecks(t, seen);
  fetchAndSocketChecks(t, seen);
};

module.exports = { sharedTraffic };
