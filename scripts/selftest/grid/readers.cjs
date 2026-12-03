const { sleep } = require('./env.cjs');

const frames = () =>
  window.__vpViewer.state().cells.map((cell) => {
    const c = window.__vpViewer.ctx(cell.size);
    return {
      size: cell.size,
      app: c.w.__app,
      ws: c.d.body.dataset.ws ?? null,
      blocked: window.__vpViewer.report(cell.size).blocked.map((b) => `${b.method} ${b.path}`),
      images: [...c.d.images].map((img) => img.naturalWidth),
    };
  });

const pointer = (page) => {
  const frameAt = (i) => page.frameLocator(`iframe >> nth=${i}`);
  const wheel = async (i, dy) => {
    const box = await page.locator('iframe').nth(i).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, dy);
    await sleep(800);
  };
  const centre = async (i, target) => {
    const box = await page.locator('iframe').nth(i).boundingBox();
    const at = await target.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, inner: innerWidth };
    });
    const scale = box.width / at.inner;
    return [box.x + at.x * scale, box.y + at.y * scale];
  };
  const spot = (i, selector) => centre(i, frameAt(i).locator(selector));
  const wheelOver = async (i, selector, dx, dy) => {
    await page.mouse.move(...(await centre(i, frameAt(i).locator(selector).first())));
    await page.mouse.wheel(dx, dy);
    await sleep(800);
  };
  return { frameAt, wheel, spot, wheelOver };
};

const scrollReaders = (page) => ({
  tops: () =>
    page.evaluate(() =>
      window.__vpViewer.state().cells.map((cell) => {
        const c = window.__vpViewer.ctx(cell.size);
        const tools = c.d.querySelector('.tools').getBoundingClientRect().bottom;
        const top = [...c.d.querySelectorAll('h2')].find((h) => h.getBoundingClientRect().bottom > tools);
        return { size: cell.size, y: c.d.scrollingElement.scrollTop, top: top?.textContent };
      }),
    ),
  areas: () =>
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
    ),
});

const actionReaders = (page) => ({
  readFrames: () =>
    page.evaluate(() =>
      window.__vpViewer.state().cells.map((cell) => {
        const d = window.__vpViewer.ctx(cell.size).d;
        return {
          size: cell.size,
          count: d.querySelector('#count').dataset.count,
          q: d.querySelector('#q').value,
          mirror: d.querySelector('#q').dataset.mirror,
          agree: d.querySelector('#agree').checked,
          overlay: !!d.querySelector('.v-overlay--active'),
          note: cell.sync,
        };
      }),
    ),
  findState: () =>
    page.evaluate(() =>
      window.__vpViewer.state().cells.map((cell) => {
        const c = window.__vpViewer.ctx(cell.size);
        const field = [...c.d.querySelectorAll('input[placeholder="Keyword"]')].find((el) => el.getClientRects().length > 0);
        return {
          size: cell.size,
          value: field?.value ?? null,
          trusted: c.w.__app.trusted,
          blurs: c.w.__app.blurs,
          focus: c.d.hasFocus(),
          options: c.d.querySelectorAll('[role="option"]').length,
          layers: c.d.querySelectorAll('.find-layer, .sugg').length,
          route: c.d.body.dataset.route,
          note: cell.sync,
        };
      }),
    ),
  routesNow: () =>
    page.evaluate(() => window.__vpViewer.state().cells.map((cell) => window.__vpViewer.ctx(cell.size).d.body.dataset.route)),
});

const extrasOf = (page) => () =>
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

const until = async (read, ok, ms = 5000) => {
  let value = await read();
  for (const end = Date.now() + ms; Date.now() < end && !ok(value); value = await read()) await sleep(100);
  return value;
};
const missing = (list, label) => list.slice(0, 2).every((s) => s.note === `missing: ${label}`);

const readers = (page) => ({ ...pointer(page), ...scrollReaders(page), ...actionReaders(page), extras: extrasOf(page), until, missing });

module.exports = { frames, readers };
