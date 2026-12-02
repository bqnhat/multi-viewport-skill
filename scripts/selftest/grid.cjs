const fs = require('fs');
const http = require('http');
const path = require('path');
const { pathToFileURL } = require('url');
const { playwright: loadPlaywright } = require('./selftest.config.cjs');

const [out, tag] = process.argv.slice(2);
const scripts = path.join(__dirname, '..');
const appDir = path.join(out, 'grid-app');
const statsFile = path.join(out, `server-${tag}.json`);
const PORT = 4599;
const SIZES = [
  ['a', 360, 640, 560, 620],
  ['b', 390, 844, 664, 797],
  ['c', 820, 1180, 1110, 1156],
];
const SHARED = ['/api/get-a', '/api/get-list', '/api/get-empty', '/api/get-json', '/api/get-b', '/api/search-c'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = () => JSON.parse(fs.readFileSync(statsFile, 'utf8'));

const boot = `({
  label: 'GRID #0 selftest',
  sizes: ${JSON.stringify(SIZES)},
  ready: '.main-content > *',
  initial: { view: 'grid', size: '390x844', frame: 'bars', page: 'Home', scenario: 'Open' },
  pages: [{ name: 'Home', path: '/' }, { name: 'Other', path: '/other' }],
  hookConfig: { patch: [{ match: /get-a$/, fn: (data) => ({ ...data, patched: (data.patched ?? 0) + 1 }) }] },
  scenarios: [{
    name: 'Open',
    run: async (c) => {
      await c.click('#open');
      return c.find('.v-overlay--active') ? 'open' : 'NOT-OPEN';
    },
  }],
})`;

const start = async ({ hook, viewer, boot }) => {
  const strip = (s) => s.trim().replace(/;\s*$/, '');
  localStorage.setItem('__vpViewerSrc', strip(viewer));
  localStorage.setItem('__vpHookSrc', strip(hook));
  localStorage.setItem('__vpBoot', boot);
  return (0, eval)(strip(viewer))((0, eval)(boot));
};
const frames = () =>
  window.__vpViewer.state().cells.map((cell) => {
    const c = window.__vpViewer.ctx(cell.size);
    return { size: cell.size, app: c.w.__app, ws: c.d.body.dataset.ws ?? null, blocked: window.__vpViewer.report(cell.size).blocked.map((b) => `${b.method} ${b.path}`), images: [...c.d.images].map((img) => img.naturalWidth) };
  });

async function main() {
  fs.rmSync(appDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(appDir, 'node_modules'), { recursive: true });
  for (const name of ['index.html', 'app.js']) fs.copyFileSync(path.join(__dirname, 'app4', name), path.join(appDir, name));
  const { writeViewerHost } = await import(pathToFileURL(path.join(scripts, 'viewer-host.mjs')).href);
  writeViewerHost(appDir, { hook: path.join(__dirname, '..', 'write-block-hook.js') });
  const read = (name) => fs.readFileSync(path.join(appDir, 'node_modules', 'vp-viewer', name), 'utf8');

  const web = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    let file = path.resolve(appDir, `.${pathname}`);
    if (!file.startsWith(appDir) || !fs.existsSync(file) || !fs.statSync(file).isFile()) file = path.join(appDir, 'index.html');
    const script = file.endsWith('.js');
    res.writeHead(200, { 'content-type': script ? 'text/javascript' : /\.html?$/.test(file) ? 'text/html' : 'text/plain' });
    setTimeout(() => res.end(fs.readFileSync(file)), script ? 150 : 0);
  });
  await new Promise((resolve) => web.listen(PORT, 'localhost', resolve));

  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, hasTouch: true });
  const checks = [];
  const check = (name, ok, detail) => checks.push([name, !!ok, detail]);
  const counts = (paths) => paths.map((p) => server().paths[p] ?? 0);
  const all = (list, n) => list.every((x) => x === n);
  try {
    await page.goto(`http://localhost:${PORT}/node_modules/vp-viewer/index.htm`);
    const first = await page.evaluate(start, { hook: read('write-block-hook.txt'), viewer: read('viewport-viewer.txt'), boot });
    await sleep(300);
    const cells = await page.evaluate(frames);
    const state = await page.evaluate(() => window.__vpViewer.state());
    const s1 = server();
    await page.screenshot({ path: path.join(out, 'grid.png') });

    check('viewer started in grid view with the hook on', first.installed && state.view === 'grid' && state.hook && !state.late, JSON.stringify({ installed: first.installed, view: state.view, hook: state.hook, late: state.late }));
    check('3 frames loaded and the scenario ran in each', state.cells.length === 3 && state.cells.every((c) => c.loaded && c.hook && c.note === 'open'), JSON.stringify(state.cells));
    check('each shared API call reached the server once for 3 frames', all(counts(SHARED), 1), JSON.stringify(s1.paths));
    check('the blocked write never reached the server', !s1.paths['/api/update-thing'] && cells.every((c) => c.blocked.includes('POST /api/update-thing')), JSON.stringify(cells.map((c) => c.blocked)));
    check('every frame got the same XHR answers', cells.every((c) => c.app.a.status === 200 && c.app.a.state === 4 && c.app.a.text === cells[0].app.a.text && c.app.list.text === cells[0].app.list.text && c.app.empty.status === 200 && c.app.empty.text === cells[0].app.empty.text && c.app.a.url === 'http://127.0.0.1:4598/api/get-a'), JSON.stringify(cells.map((c) => c.app.a)));
    check('the hook patch ran once in every frame', cells.every((c) => JSON.parse(c.app.a.text).patched === 1), cells.map((c) => c.app.a.text).join(' '));
    check('a json XHR answers an object in every frame', cells.every((c) => c.app.json.status === 200 && c.app.json.response?.v === '/api/get-json'.length), JSON.stringify(cells.map((c) => c.app.json)));
    check('every frame got the same fetch answers', cells.every((c) => c.app.b.status === 200 && c.app.b.body.v === '/api/get-b'.length && c.app.b.url === 'http://127.0.0.1:4598/api/get-b?x=1' && c.app.c.body.v === '/api/search-c'.length), JSON.stringify(cells.map((c) => [c.app.b, c.app.c])));
    check('reused answers keep a date header', cells.every((c) => !Number.isNaN(Date.parse(c.app.a.date)) && /json/.test(c.app.a.type)), JSON.stringify(cells.map((c) => [c.app.a.date, c.app.a.type])));
    check('download-* is not shared and is reported', s1.paths['/api/download-file'] === 3 && state.share.passed['GET /api/download-file'] === 3, JSON.stringify(state.share.passed));
    check('the share report counts 6 calls sent once', state.share.calls === 6 && state.share.sent === 6 && state.share.reused === 12 && !state.share.repeated.length, JSON.stringify(state.share));
    check('one WebSocket for 3 frames', s1.wsUpgrades === 1 && state.share.sockets.real === 1 && state.share.sockets.attached === 3, JSON.stringify({ upgrades: s1.wsUpgrades, sockets: state.share.sockets }));
    check('every frame received the socket message', cells.every((c) => c.ws === 'hello' && c.app.wsOpen), JSON.stringify(cells.map((c) => c.ws)));
    check('only one frame sends on the socket', s1.wsMessages === 1, `wsMessages ${s1.wsMessages}`);
    check('each image reached the server once', all(counts(['/img/p.png', '/img/q.png']), 1) && cells.every((c) => c.images.every((w) => w > 0)), JSON.stringify(counts(['/img/p.png', '/img/q.png'])));

    const turned = await page.evaluate(async () => {
      const state = window.__vpViewer.rotate('390x844');
      await new Promise((r) => setTimeout(r, 200));
      const c = window.__vpViewer.ctx('390x844');
      return { cell: state.cells.find((cell) => cell.size === '390x844'), inner: [c.w.innerWidth, c.w.innerHeight], W: c.W, H: c.H, landscape: c.landscape, overlay: !!c.find('.v-overlay--active'), rotated: window.__vpViewer.selection().rotated };
    });
    check('a frame turns to landscape in place, with no API call', turned.cell.landscape && turned.cell.frameSize === '844x340' && turned.inner.join('x') === '844x340' && turned.landscape && turned.overlay && turned.rotated.join() === '390x844' && all(counts(SHARED), 1), JSON.stringify(turned));
    const back = await page.evaluate(() => window.__vpViewer.rotate('390x844').cells.find((cell) => cell.size === '390x844'));
    check('the same button turns it back to portrait', !back.landscape && back.frameSize === '390x664', JSON.stringify(back));

    const zoomed = await page.evaluate(async () => {
      const v = window.__vpViewer;
      const before = v.state().cells.map((cell) => [cell.size, cell.scale]);
      v.zoomFrame('390x844', 100);
      const big = v.zoomFrame('390x844', '+').cells.find((cell) => cell.size === '390x844');
      const smaller = v.zoomFrame('390x844', '-').cells.find((cell) => cell.size === '390x844');
      const others = v.state().cells.filter((cell) => cell.size !== '390x844').map((cell) => [cell.size, cell.scale]);
      const c = v.ctx('390x844');
      const inner = [c.w.innerWidth, c.w.innerHeight];
      const saved = v.selection().frameZoom;
      const reset = v.zoomFrame('390x844', null).cells.find((cell) => cell.size === '390x844');
      return { before, big, smaller, others, inner, saved, reset };
    });
    check('a frame zooms on its own, keeps its page size and sends no API call', zoomed.big.zoom === 125 && zoomed.big.scale === 1.25 && zoomed.smaller.zoom === 100 && zoomed.saved['390x844'] === 100 && zoomed.inner.join('x') === '390x664' && zoomed.others.every(([size, scale]) => scale === zoomed.before.find(([s]) => s === size)[1]) && zoomed.reset.zoom === null && all(counts(SHARED), 1), JSON.stringify(zoomed));

    const alone = await page.evaluate(async () => {
      const v = window.__vpViewer;
      const on = v.focus('360x640');
      const c = v.ctx('360x640');
      const inner = [c.w.innerWidth, c.w.innerHeight];
      const hidden = v.state().cells.filter((cell) => !cell.shown).map((cell) => cell.size);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      return { focus: on.focus, cell: on.cells.find((cell) => cell.size === '360x640'), inner, hidden, after: v.state().focus, shownAfter: v.state().cells.every((cell) => cell.shown) };
    });
    check('one frame is shown alone and larger, Esc returns, no reload or API call', alone.focus === '360x640' && alone.cell.shown && alone.cell.scale > zoomed.before.find(([s]) => s === '360x640')[1] && alone.inner.join('x') === '360x560' && alone.hidden.length === 2 && alone.after === null && alone.shownAfter && all(counts(SHARED), 1), JSON.stringify(alone));

    const frameAt = (i) => page.frameLocator(`iframe >> nth=${i}`);
    const wheel = async (i, dy) => {
      const box = await page.locator('iframe').nth(i).boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel(0, dy);
      await sleep(800);
    };
    const tops = () =>
      page.evaluate(() =>
        window.__vpViewer.state().cells.map((cell) => {
          const c = window.__vpViewer.ctx(cell.size);
          const tools = c.d.querySelector('.tools').getBoundingClientRect().bottom;
          const top = [...c.d.querySelectorAll('h2')].find((h) => h.getBoundingClientRect().bottom > tools);
          return { size: cell.size, y: c.d.scrollingElement.scrollTop, top: top?.textContent };
        }),
      );
    await page.evaluate(() => window.__vpViewer.state().cells.forEach((cell) => window.__vpViewer.ctx(cell.size).d.querySelector('.v-overlay--active')?.remove()));
    const syncOn = await page.evaluate(() => window.__vpViewer.select({ sync: { scroll: true } }));
    const savedSync = JSON.parse(await page.evaluate(() => localStorage.getItem('__vpSel'))).sync;
    check('turning scroll sync on reloads nothing and is saved', syncOn.sync.scroll && !syncOn.sync.act && savedSync.scroll && all(counts(SHARED), 1), JSON.stringify({ state: syncOn.sync, savedSync }));
    await wheel(0, 1500);
    const down = await tops();
    check('a real wheel in one frame brings the same section to the top of every frame', down[0].y > 0 && down.every((s) => s.top === down[0].top) && new Set(down.map((s) => s.y)).size === 3, JSON.stringify(down));
    await wheel(2, -600);
    const up = await tops();
    check('any frame can lead the scroll', up[2].y < down[2].y && up.every((s) => s.top === up[2].top), JSON.stringify(up));
    await page.evaluate(() => window.__vpViewer.select({ sync: { scroll: false } }));
    await wheel(0, 900);
    const off = await tops();
    check('with scroll sync off the other frames stay', off[0].y !== up[0].y && off[1].y === up[1].y && off[2].y === up[2].y, JSON.stringify(off));
    await page.evaluate(() => window.__vpViewer.scrollAll(0));

    const wheelOver = async (i, selector, dx, dy) => {
      const box = await page.locator('iframe').nth(i).boundingBox();
      const spot = await frameAt(i).locator(selector).first().evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, inner: innerWidth };
      });
      const scale = box.width / spot.inner;
      await page.mouse.move(box.x + spot.x * scale, box.y + spot.y * scale);
      await page.mouse.wheel(dx, dy);
      await sleep(800);
    };
    const areas = () =>
      page.evaluate(() =>
        window.__vpViewer.state().cells.map((cell) => {
          const d = window.__vpViewer.ctx(cell.size).d;
          const list = d.querySelector('.pane-list');
          const table = d.querySelector('.v-table__wrapper');
          const lt = list.querySelector('.head').getBoundingClientRect().bottom;
          const tl = table.getBoundingClientRect().left;
          return {
            size: cell.size,
            page: d.scrollingElement.scrollTop,
            listTop: list.scrollTop,
            row: [...list.children].find((el) => !el.classList.contains('head') && el.getBoundingClientRect().bottom > lt + 1)?.textContent,
            tableLeft: table.scrollLeft,
            share: +(table.scrollLeft / (table.scrollWidth - table.clientWidth)).toFixed(3),
            col: [...table.querySelectorAll('span')].find((el) => el.getBoundingClientRect().right > tl + 1)?.textContent,
          };
        }),
      );
    await page.evaluate(() => window.__vpViewer.select({ sync: { scroll: true } }));
    await wheelOver(0, '.pane-list', 0, 300);
    await wheelOver(1, '.v-table__wrapper', 500, 0);
    const inner = await areas();
    const same = (key) => inner.every((s) => s[key] && s[key] === inner[0][key]);
    check('an inner list and a sideways table bring the same row and column to the edge in every frame, the page stays', same('row') && same('col') && inner[0].row !== 'row 1' && inner[0].col !== 'col 1' && new Set(inner.map((s) => s.listTop)).size > 1 && new Set(inner.map((s) => s.share)).size > 1 && inner.every((s) => s.page === 0), JSON.stringify(inner));
    await page.evaluate(() => window.__vpViewer.select({ sync: { scroll: false } }));
    await wheelOver(1, '.pane-list', 0, 400);
    await page.evaluate(() => window.__vpViewer.select({ sync: { scroll: true } }));
    const gap = await frameAt(0).locator('.pane-list').evaluate((el) => Math.round(el.getBoundingClientRect().top - document.querySelector('.tools').getBoundingClientRect().bottom + 12));
    await wheelOver(0, 'h2', 0, gap);
    const nudged = await areas();
    check('a row of an inner list is not used to line up the page', nudged.every((s) => s.page > 0), JSON.stringify({ gap, nudged }));
    await page.evaluate(() => window.__vpViewer.select({ sync: { scroll: false } }));
    await page.evaluate(() => window.__vpViewer.scrollAll(0));

    await page.evaluate(() => window.__vpViewer.select({ sync: { act: true } }));
    const readFrames = () =>
      page.evaluate(() =>
        window.__vpViewer.state().cells.map((cell) => {
          const d = window.__vpViewer.ctx(cell.size).d;
          return { size: cell.size, count: d.querySelector('#count').dataset.count, q: d.querySelector('#q').value, mirror: d.querySelector('#q').dataset.mirror, agree: d.querySelector('#agree').checked, overlay: !!d.querySelector('.v-overlay--active'), note: cell.sync };
        }),
      );
    await frameAt(0).locator('#count').click();
    await frameAt(0).locator('#q').click();
    await page.keyboard.type('abc');
    await frameAt(0).locator('label').first().click();
    await sleep(1500);
    const acted = await readFrames();
    check('a real click, typing and a label click are replayed once in every frame', acted.every((s) => s.count === '1' && s.q === 'abc' && s.mirror === 'abc' && s.agree), JSON.stringify(acted));
    check('the replayed frames name the last action', acted.slice(1).every((s) => /Agree/.test(s.note)), JSON.stringify(acted.map((s) => s.note)));
    await frameAt(1).locator('#open').click();
    await sleep(1200);
    const opened = await readFrames();
    await page.keyboard.press('Escape');
    await sleep(1200);
    const closed = await readFrames();
    check('a click opens the overlay everywhere and Escape closes it everywhere', opened.every((s) => s.overlay) && closed.every((s) => !s.overlay), JSON.stringify({ opened: opened.map((s) => s.overlay), closed: closed.map((s) => s.overlay) }));
    await frameAt(2).locator('#wide').click();
    let wide = await readFrames();
    for (let i = 0; i < 80 && wide.slice(0, 2).some((s) => !/^missing/.test(s.note)); i++) {
      await sleep(100);
      wide = await readFrames();
    }
    check('a control missing in a smaller frame is reported, not clicked elsewhere', wide[0].note === 'missing: button "Wide only"' && wide[1].note === 'missing: button "Wide only"' && wide.every((s) => s.count === '1'), JSON.stringify(wide.map((s) => s.note)));
    await frameAt(0).locator('#iconlink').click();
    await sleep(1500);
    const icon = await page.evaluate(() => window.__vpViewer.state().cells.map((cell) => ({ route: window.__vpViewer.ctx(cell.size).d.body.dataset.route, held: window.__vpViewer.report(cell.size).held.length })));
    check('an icon link without text is matched by its href, not by order', icon.every((s) => s.route === '/icon-route' && s.held === 0), JSON.stringify(icon));
    const findState = () =>
      page.evaluate(() =>
        window.__vpViewer.state().cells.map((cell) => {
          const c = window.__vpViewer.ctx(cell.size);
          const field = [...c.d.querySelectorAll('input[placeholder="Keyword"]')].find((el) => el.getClientRects().length > 0);
          return { size: cell.size, value: field?.value ?? null, trusted: c.w.__app.trusted, blurs: c.w.__app.blurs, focus: c.d.hasFocus(), options: c.d.querySelectorAll('[role="option"]').length, layers: c.d.querySelectorAll('.find-layer, .sugg').length, route: c.d.body.dataset.route, note: cell.sync };
        }),
      );
    await frameAt(0).locator('#find').click();
    await sleep(1200);
    await page.keyboard.type('ab', { delay: 80 });
    await sleep(1500);
    const found = await findState();
    check(
      'typing after a field that focuses itself opens stays in the clicked frame and reaches every frame, the inline field of the wide frame included',
      found.every((s) => s.value === 'ab' && s.options === 3) && found[0].trusted === 2 && found[1].trusted === 0 && found[2].trusted === 0,
      JSON.stringify(found),
    );
    const pickedAt = Date.now();
    await frameAt(0).locator('[role="option"]').nth(1).click();
    let picked = await findState();
    while (Date.now() - pickedAt < 6000 && !picked.every((s) => s.route === '/pick?x=ab%20two')) {
      await sleep(100);
      picked = await findState();
    }
    const pickMs = Date.now() - pickedAt;
    check('picking a suggestion is replayed in every frame within 2.5 s and leaves no layer open', picked.every((s) => s.route === '/pick?x=ab%20two' && s.layers === 0) && pickMs < 2500, JSON.stringify({ pickMs, picked }));
    const until = async (read, ok, ms = 5000) => {
      let value = await read();
      for (const end = Date.now() + ms; Date.now() < end && !ok(value); value = await read()) await sleep(100);
      return value;
    };
    const extras = () =>
      page.evaluate(() =>
        window.__vpViewer.state().cells.map((cell) => {
          const d = window.__vpViewer.ctx(cell.size).d;
          return {
            size: cell.size,
            note: cell.sync,
            drops: [...d.querySelectorAll('.drop')].map((el) => el.dataset.n).join(''),
            del: d.querySelector('#del').dataset.n,
            searches: d.body.dataset.searches ?? null,
            q2: d.querySelector('[aria-label="Query2"]').value,
            name: d.querySelector('#nameform').dataset.n,
            boxes: d.querySelector('[aria-label="Boxes"]').value,
            plus: !d.querySelector('.plus').hidden,
            boxBlurs: window.__vpViewer.ctx(cell.size).w.__app.boxBlurs,
            realBlurs: window.__vpViewer.ctx(cell.size).w.__app.boxRealBlurs,
            focus: d.hasFocus() ? (d.activeElement?.getAttribute('aria-label') ?? d.activeElement?.tagName) : null,
            toggle: d.querySelector('#t').checked,
            agree: d.querySelector('#agree').checked,
            overlay: !!d.querySelector('.v-overlay--active'),
            modal: d.querySelector('dialog input')?.value ?? null,
            modalTrusted: window.__vpViewer.ctx(cell.size).w.__app.modalTrusted,
            posts: window.__vpViewer.report(cell.size).blocked.filter((b) => b.path === '/api/update-form').length,
          };
        }),
      );
    const missing = (list, label) => list.slice(0, 2).every((s) => s.note === `missing: ${label}`);
    await frameAt(2).locator('.drop').nth(2).click();
    const third = await until(extras, (list) => missing(list, 'button "Drop"'), 4000);
    check('a third row that only the wide frame has is reported missing, the single row of a narrow frame is not pressed', third.map((s) => s.drops).join() === '000,000,001' && missing(third, 'button "Drop"'), JSON.stringify(third.map((s) => [s.drops, s.note])));
    await frameAt(2).locator('#ask').click();
    await frameAt(2).locator('.del-layer button').click();
    const deleted = await until(extras, (list) => missing(list, 'button "Delete"'), 6000);
    check('a dialog button whose dialog is not open in a narrow frame is reported missing, the page button of the same name is not pressed', deleted.every((s) => s.del === '0') && missing(deleted, 'button "Delete"'), JSON.stringify(deleted.map((s) => [s.del, s.note])));
    await frameAt(2).locator('#wide2').click();
    await frameAt(2).locator('[aria-label="Query2"]').click();
    await page.keyboard.type('abc');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('xyz');
    const searched = await until(extras, (list) => list.every((s) => s.q2 === 'xyz'), 6000);
    check('a value typed before Enter is applied before that Enter, even with a newer value queued behind it', searched.every((s) => s.searches === 'abc' && s.q2 === 'xyz'), JSON.stringify(searched.map((s) => [s.searches, s.q2])));
    await frameAt(0).locator('[aria-label="Name"]').click();
    await page.keyboard.press('Enter');
    await sleep(1500);
    const submitted = await extras();
    check('Enter in a form with a submit button submits once in every frame', submitted.every((s) => s.name === '1'), JSON.stringify(submitted.map((s) => s.name)));
    await frameAt(0).locator('[aria-label="Boxes"]').click();
    await frameAt(0).locator('.plus').click();
    const stepped = await until(extras, (list) => list.every((s) => s.boxes === '1'), 4000);
    check('a click into a field focuses it in every frame, so a button shown only while it is focused can be pressed everywhere', stepped.every((s) => s.boxes === '1' && s.plus), JSON.stringify(stepped.map((s) => [s.boxes, s.plus, s.note])));
    await frameAt(0).locator('.step').click({ position: { x: 4, y: 8 } });
    await frameAt(0).locator('.plus').click();
    const kept = await until(extras, (list) => list.every((s) => s.boxes === '2'), 4000);
    check('a click that blurs the field between mousedown and click is replayed in that order, so what the app keeps open stays open everywhere', kept.every((s) => s.boxes === '2' && s.plus), JSON.stringify(kept.map((s) => [s.boxes, s.plus, s.note])));
    for (const scroll of [false, true]) {
      await page.evaluate((on) => window.__vpViewer.select({ sync: { scroll: on } }), scroll);
      await frameAt(0).locator('[aria-label="Boxes"]').click();
      const focused = await until(extras, (list) => list.every((s) => s.plus), 3000);
      await wheel(1, 40);
      const wheeled = await extras();
      await frameAt(0).locator('.plus').click();
      const pressed = await until(extras, (list) => list.every((s) => s.boxes === String(Number(focused[0].boxes) + 1)), 4000);
      await page.keyboard.type('7');
      const typed = await until(extras, (list) => list.every((s) => s.boxes === pressed[0].boxes + '7'), 4000);
      check(
        `a wheel over another frame (Scroll ${scroll ? 'on' : 'off'}) leaves the field focused in every frame, so its button and typing still reach all of them`,
        wheeled.every((s, i) => s.plus && s.boxBlurs === focused[i].boxBlurs) && pressed.every((s) => s.boxes === pressed[0].boxes && s.plus && !/^missing/.test(s.note)) && typed.every((s) => s.boxes === pressed[0].boxes + '7' && s.plus),
        JSON.stringify({ wheeled: wheeled.map((s) => [s.plus, s.boxBlurs]), before: focused.map((s) => s.boxBlurs), pressed: pressed.map((s) => [s.boxes, s.plus, s.note]), typed: typed.map((s) => s.boxes) }),
      );
      await frameAt(0).locator('[aria-label="Boxes"]').fill('2');
    }
    await page.evaluate(() => window.__vpViewer.select({ sync: { scroll: false } }));
    await frameAt(1).locator('[aria-label="Boxes"]').click();
    const taken = await until(extras, (list) => list.every((s) => s.plus), 3000);
    await frameAt(1).locator('.plus').click();
    const other = await until(extras, (list) => list.every((s) => s.boxes === '3'), 4000);
    check('a click in another frame makes that frame the one the others copy', taken.every((s) => s.plus) && other.every((s) => s.boxes === '3' && s.plus), JSON.stringify({ taken: taken.map((s) => s.plus), other: other.map((s) => [s.boxes, s.plus, s.note]) }));
    await frameAt(0).locator('.plus').click();
    const direct = await until(extras, (list) => list.every((s) => s.boxes === '4'), 4000);
    check('a button shown by the copied focus can be pressed directly in a frame that only has the copy', direct.every((s) => s.boxes === '4' && s.plus), JSON.stringify(direct.map((s) => [s.boxes, s.plus, s.note])));
    check('the frame that hands its focus over sees no blur of its own field', direct[1].realBlurs === other[1].realBlurs && direct[0].focus === 'Boxes', JSON.stringify({ before: other.map((s) => [s.realBlurs, s.focus]), after: direct.map((s) => [s.realBlurs, s.focus]) }));
    await frameAt(1).locator('.minus').click();
    const lowered = await until(extras, (list) => list.every((s) => s.boxes === '3'), 4000);
    await frameAt(2).locator('.plus').click();
    const raised = await until(extras, (list) => list.every((s) => s.boxes === '4'), 4000);
    check(
      'buttons of a focused field can be pressed in one frame after another, also when the last press left the focus on a button',
      lowered.every((s) => s.boxes === '3' && s.plus) && raised.every((s) => s.boxes === '4' && s.plus),
      JSON.stringify({ lowered: lowered.map((s) => [s.boxes, s.plus, s.note]), raised: raised.map((s) => [s.boxes, s.plus, s.note]) }),
    );
    await page.evaluate(() => window.__vpViewer.select({ sync: { act: false } }));
    await frameAt(0).locator('[aria-label="Boxes"]').click();
    await page.evaluate(() => window.__vpViewer.select({ sync: { act: true } }));
    await frameAt(0).locator('.plus').click();
    const healed = await until(extras, (list) => list.every((s) => s.boxes === '5'), 4000);
    check('a frame without the focus the acting frame already has gets it before the next click is replayed', healed.every((s) => s.boxes === '5' && s.plus), JSON.stringify(healed.map((s) => [s.boxes, s.plus, s.note])));
    await frameAt(0).locator('label[for="t"]').click();
    const toggled = await until(extras, (list) => list.every((s) => s.toggle), 4000);
    check('a checkbox hidden behind its label is replayed', toggled.every((s) => s.toggle), JSON.stringify(toggled.map((s) => [s.toggle, s.note])));
    await frameAt(0).locator('[aria-label="Boxes"]').hover();
    const hovered = await until(extras, (list) => list.every((s) => s.plus), 3000);
    await frameAt(0).locator('.plus').click();
    const hoverPressed = await until(extras, (list) => list.every((s) => s.boxes === String(Number(hovered[0].boxes) + 1)), 4000);
    await frameAt(0).locator('label[for="t"]').hover();
    const unhovered = await until(extras, (list) => list.every((s) => !s.plus), 3000);
    check(
      'a button shown only while the pointer is over its field appears in every frame, can be pressed without focusing the field, and goes when the pointer leaves',
      hovered.every((s) => s.plus && s.boxes === hovered[0].boxes) && hoverPressed.every((s) => s.boxes === String(Number(hovered[0].boxes) + 1) && s.plus) && unhovered.every((s) => !s.plus),
      JSON.stringify({ hovered: hovered.map((s) => [s.boxes, s.plus]), pressed: hoverPressed.map((s) => [s.boxes, s.plus, s.note]), left: unhovered.map((s) => s.plus) }),
    );
    await frameAt(0).locator('[aria-label="Boxes"]').click();
    const typing = await until(extras, (list) => list.every((s) => s.plus), 3000);
    await frameAt(1).locator('.pane-list').scrollIntoViewIfNeeded();
    await sleep(300);
    const bar = await frameAt(1).locator('.pane-list').boundingBox();
    await page.mouse.move(bar.x + bar.width - 3, bar.y + bar.height / 2);
    await page.mouse.down();
    await sleep(120);
    await page.mouse.up();
    await sleep(700);
    const barred = await extras();
    check(
      'a press on a scrollbar of another frame leaves the field being typed in, and its copies, as they are',
      barred[0].focus === 'Boxes' && barred.every((s, i) => s.plus && s.boxBlurs === typing[i].boxBlurs),
      JSON.stringify({ before: typing.map((s) => [s.plus, s.boxBlurs, s.focus]), after: barred.map((s) => [s.plus, s.boxBlurs, s.focus]) }),
    );
    await frameAt(0).locator('[aria-label="Boxes"]').click();
    const retyping = await until(extras, (list) => list.every((s) => s.plus), 3000);
    const cdp = await page.context().newCDPSession(page);
    await page.evaluate(() => {
      const w = window.__vpViewer.ctx(window.__vpViewer.state().cells[1].size).w;
      w.__touches = { down: 0, up: 0, cancel: 0 };
      for (const [type, slot] of [['pointerdown', 'down'], ['pointerup', 'up'], ['pointercancel', 'cancel']]) w.addEventListener(type, (event) => event.isTrusted && event.pointerType === 'touch' && (w.__touches[slot] += 1), true);
    });
    const touches = () => page.evaluate(() => ({ ...window.__vpViewer.ctx(window.__vpViewer.state().cells[1].size).w.__touches }));
    const pane = await page.locator('iframe').nth(1).boundingBox();
    await cdp.send('Input.synthesizeScrollGesture', { x: Math.round(pane.x + pane.width / 2), y: Math.round(pane.y + pane.height / 2), yDistance: -60, gestureSourceType: 'touch', speed: 400 });
    await sleep(900);
    const swiped = await extras();
    const swipe = await touches();
    check(
      'a touch scroll in another frame leaves the field being typed in, and its copies, as they are',
      swipe.down > 0 && swiped[0].focus === 'Boxes' && swiped.every((s, i) => s.plus && s.boxBlurs === retyping[i].boxBlurs),
      JSON.stringify({ swipe, before: retyping.map((s) => [s.plus, s.boxBlurs, s.focus]), after: swiped.map((s) => [s.plus, s.boxBlurs, s.focus]) }),
    );
    await frameAt(1).locator('.plus').scrollIntoViewIfNeeded();
    await sleep(300);
    const tapAt = await frameAt(1).locator('.plus').boundingBox();
    await page.touchscreen.tap(tapAt.x + tapAt.width / 2, tapAt.y + tapAt.height / 2);
    const tapped = await until(extras, (list) => list.every((s) => s.boxes === String(Number(retyping[0].boxes) + 1)), 4000);
    const tap = await touches();
    check('a tap in another frame still presses there and in every other frame', tap.up > swipe.up && tapped.every((s) => s.boxes === String(Number(retyping[0].boxes) + 1) && s.plus), JSON.stringify({ tap, tapped: tapped.map((s) => [s.boxes, s.plus, s.note, s.focus]) }));
    await cdp.detach();
    await page.evaluate(() => window.__vpViewer.select({ sync: { act: false } }));
    await frameAt(1).locator('#agree').click();
    await page.evaluate(() => window.__vpViewer.select({ sync: { act: true } }));
    await frameAt(0).locator('#agree').click();
    await sleep(1200);
    const agreed = await extras();
    check('a checkbox takes the state of the acting frame instead of a blind toggle', agreed.every((s) => s.agree === agreed[0].agree), JSON.stringify(agreed.map((s) => s.agree)));
    await frameAt(2).locator('#open').click();
    await until(extras, (list) => list.every((s) => s.overlay), 3000);
    await frameAt(2).getByRole('button', { name: 'Print' }).click();
    await page.keyboard.press('Escape');
    const escaped = await until(extras, (list) => list.every((s) => !s.overlay), 6000);
    check('Escape with the focus on a control the other frames do not have still closes the overlay everywhere', escaped.every((s) => !s.overlay), JSON.stringify(escaped.map((s) => [s.overlay, s.note])));

    const before = await findState();
    await frameAt(0).locator('#find').click();
    await sleep(1200);
    await page.keyboard.type('cd', { delay: 80 });
    const held = await until(findState, (list) => list.every((s) => s.value === 'cd' && s.options === 3), 4000);
    check('the field of the acting frame gets no blur while the other frames open their own field', held.every((s) => s.value === 'cd' && s.options === 3) && held[0].blurs === before[0].blurs && held[0].focus, JSON.stringify({ before: before.map((s) => s.blurs), held }));
    await page.evaluate(() => {
      const outside = document.createElement('button');
      outside.id = '__outside';
      outside.style.cssText = 'position:fixed;right:0;bottom:0;width:12px;height:12px;opacity:0;z-index:2147483647';
      document.body.appendChild(outside);
    });
    await page.locator('#__outside').click();
    const left = await until(findState, (list) => list.every((s) => s.options === 0), 2000);
    check('clicking outside the frames ends the hold: every frame closes what depended on focus', left.every((s) => s.options === 0), JSON.stringify(left.map((s) => [s.options, s.focus])));
    await sleep(1700);
    await frameAt(1).locator('input[placeholder="Keyword"]:visible').focus();
    await page.keyboard.type('zz', { delay: 80 });
    const moved = await until(findState, (list) => list.every((s) => s.value === 'cdzz' && s.options === 3), 4000);
    check('focus that reaches another frame without a click makes that frame the acting one, and the earlier frame follows it', moved.every((s) => s.value === 'cdzz' && s.options === 3) && moved[1].focus && moved[1].trusted === held[1].trusted + 2, JSON.stringify(moved));
    await page.evaluate(() => window.__vpViewer.select({ sync: { act: false } }));
    const released = await until(findState, (list) => list[0].options === 0 && list[2].options === 0, 2000);
    check('turning Actions off releases the focus held in the other frames', released[0].options === 0 && released[2].options === 0 && released[1].options === 3, JSON.stringify(released.map((s) => s.options)));
    await page.evaluate(() => {
      window.__vpViewer.state().cells.forEach((cell) => window.__vpViewer.ctx(cell.size).d.querySelectorAll('.find-layer, .sugg').forEach((el) => el.remove()));
      return window.__vpViewer.select({ sync: { act: true } });
    });
    await frameAt(0).locator('#modal').click();
    await sleep(1200);
    await page.keyboard.type('mm', { delay: 80 });
    const modal = await until(extras, (list) => list.every((s) => s.modal === 'mm'), 4000);
    check('a field the browser focuses by itself in another frame (showModal) does not take the keyboard', modal.every((s) => s.modal === 'mm') && modal.map((s) => s.modalTrusted).join() === '2,0,0', JSON.stringify(modal.map((s) => [s.modal, s.modalTrusted])));
    await page.evaluate(() => window.__vpViewer.state().cells.forEach((cell) => window.__vpViewer.ctx(cell.size).d.querySelectorAll('dialog').forEach((el) => el.remove())));
    await page.evaluate(() => window.__vpViewer.select({ sync: { scroll: true } }));
    await page.evaluate(() => window.__vpViewer.scrollAll(0));
    const colBefore = (await areas())[0].col;
    await frameAt(0).locator('.v-slide-group__next').click();
    await sleep(1500);
    const slid = await areas();
    const pressed = await page.evaluate(() => window.__vpViewer.state().cells.map((cell) => window.__vpViewer.ctx(cell.size).d.querySelector('.v-slide-group__next').dataset.n));
    check('a carousel arrow is not pressed in the other frames while Scroll is on: they follow the scroll and show the same column', pressed.join() === '1,0,0' && slid[0].col !== colBefore && slid.every((s) => s.col === slid[0].col), JSON.stringify({ pressed, colBefore, cols: slid.map((s) => s.col) }));
    await page.evaluate(() => window.__vpViewer.select({ sync: { scroll: false } }));
    await frameAt(0).locator('#post button').click();
    const posted = await until(extras, (list) => list.every((s) => s.posts === 1), 5000);
    check('a plain form POST is blocked in the clicked frame and in every frame that replays the click', !server().paths['/api/update-form'] && posted.every((s) => s.posts === 1), JSON.stringify({ server: server().paths['/api/update-form'] ?? 0, blocked: posted.map((s) => [s.posts, s.note]) }));

    await frameAt(2).locator('#wide3').click();
    await frameAt(2).locator('#count').click();
    await page.evaluate(() => window.__vpViewer.select({ sync: { act: false } }));
    await sleep(4000);
    const dropped = await readFrames();
    check('replays still queued when Actions is turned off never run', dropped[2].count === '2' && dropped[0].count === '1' && dropped[1].count === '1', JSON.stringify(dropped.map((s) => [s.size, s.count, s.note])));

    await page.evaluate(() => window.__vpViewer.select({ sync: { act: false, url: true } }));
    await frameAt(0).locator('#go').click();
    await sleep(1500);
    const routes = await page.evaluate(() => window.__vpViewer.state().cells.map((cell) => window.__vpViewer.ctx(cell.size).d.body.dataset.route));
    check('a route change in one frame moves every frame there, through the app router', routes.every((r) => r === '/other?x=1'), JSON.stringify(routes));

    const spot = async (i, selector) => {
      const box = await page.locator('iframe').nth(i).boundingBox();
      const at = await frameAt(i).locator(selector).evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, inner: innerWidth };
      });
      const scale = box.width / at.inner;
      return [box.x + at.x * scale, box.y + at.y * scale];
    };
    const routesNow = () => page.evaluate(() => window.__vpViewer.state().cells.map((cell) => window.__vpViewer.ctx(cell.size).d.body.dataset.route));
    const [older, newer] = [await spot(0, '#iconlink'), await spot(1, '#go2')];
    await page.mouse.click(...older);
    await page.mouse.click(...newer);
    const raced = await until(routesNow, (list) => list.every((r) => r === '/second'), 3000);
    check('when two frames navigate one right after the other, every frame ends at the newer place', raced.every((r) => r === '/second'), JSON.stringify(raced));

    await page.evaluate(() => window.__vpViewer.select({ sync: { act: true, url: false } }));
    await page.evaluate(() => {
      document.querySelectorAll('iframe')[1].src = 'about:blank';
    });
    await sleep(300);
    await frameAt(0).locator('#count').click();
    await sleep(1200);
    const guarded = await page.evaluate(() => ({ sync: window.__vpViewer.state().sync, counts: window.__vpViewer.state().cells.filter((c) => c.hook).map((c) => window.__vpViewer.ctx(c.size).d.querySelector('#count').dataset.count) }));
    check('actions turn themselves off when a frame loses its write block', !guarded.sync.act && /write block/.test(guarded.sync.reason) && guarded.counts.join() === '2,2', JSON.stringify(guarded));
    await page.evaluate(() => window.__vpViewer.select({ sync: { scroll: false, url: false, act: false } }));
    check('no write reached the server during sync', !server().paths['/api/update-thing'], JSON.stringify(server().paths));

    await page.evaluate(() => window.__vpViewer.select({ frame: 'screen' }));
    const state2 = await page.evaluate(() => window.__vpViewer.state());
    check('changing the frame mode sends no API call', all(counts(SHARED), 1) && state2.cells.every((c) => c.loaded && c.note === 'open') && state2.cells[0].frameSize === '360x640', JSON.stringify(server().paths));

    await page.evaluate(() => window.__vpViewer.select({ sizes: ['360x640', '820x1180'] }));
    const state3 = await page.evaluate(() => window.__vpViewer.state());
    check('choosing fewer sizes shows 2 frames and sends no API call', all(counts(SHARED), 1) && state3.cells.length === 2 && state3.size === '360x640', JSON.stringify(state3.cells.map((c) => c.size)));

    await page.evaluate(() => window.__vpViewer.reload());
    check('Reload fetches each call once more', all(counts(SHARED), 2), JSON.stringify(server().paths));

    await page.evaluate(() => window.__vpViewer.select({ page: 'Other' }));
    check('another page fetches each call once more', all(counts(SHARED), 3), JSON.stringify(server().paths));

    const single = await page.evaluate(() => window.__vpViewer.select({ view: 'single' }));
    check('single view loads one frame without sharing', all(counts(SHARED), 4) && single.view === 'single' && !('share' in single) && single.hook && single.note === 'open', JSON.stringify({ view: single.view, note: single.note }));

    const sweep = await page.evaluate(
      async ({ sweep }) => {
        const started = (0, eval)(sweep.trim().replace(/;\s*$/, ''))({ pages: ['Home'], measure: (c) => ({ overlay: !!c.find('.v-overlay--active') }) });
        for (let i = 0; i < 300 && !window.__vpSweep?.finished; i++) await new Promise((r) => setTimeout(r, 100));
        return { started, run: window.__vpSweep, after: window.__vpViewer.selection() };
      },
      { sweep: read('viewport-sweep.txt') },
    );
    check('the sweep measures every size in single view and restores the selection', sweep.started.total === 3 && sweep.run.finished && !sweep.run.errors.length && sweep.run.results.every((r) => r.overlay && r.note === 'open') && sweep.after.view === 'single', JSON.stringify({ started: sweep.started, errors: sweep.run?.errors, after: sweep.after }));
    check('no write reached the server at any point', !server().paths['/api/update-thing'], JSON.stringify(server().paths));
  } catch (error) {
    check('grid run completed', false, String(error.stack ?? error).split('\n').slice(0, 4).join(' | '));
  } finally {
    await browser.close();
    web.close();
  }
  const failed = checks.filter(([, ok]) => !ok);
  for (const [name, , detail] of failed) console.log(`  ${name}: ${detail}`);
  console.log(`${failed.length ? 'FAIL' : 'PASS'} ${tag} (${checks.length - failed.length} of ${checks.length} checks)${failed.length ? `: ${failed.map(([name]) => name).join(', ')}` : ''}`);
  process.exitCode = failed.length ? 1 : 0;
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});
