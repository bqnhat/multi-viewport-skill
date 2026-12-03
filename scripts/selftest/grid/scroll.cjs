const { SHARED } = require('./env.cjs');

const pageScroll = async ({ page, check, counts, all, wheel, tops }) => {
  await page.evaluate(() =>
    window.__vpViewer.state().cells.forEach((cell) => window.__vpViewer.ctx(cell.size).d.querySelector('.v-overlay--active')?.remove()),
  );
  const syncOn = await page.evaluate(() => window.__vpViewer.select({ sync: { scroll: true } }));
  const savedSync = JSON.parse(await page.evaluate(() => localStorage.getItem('__vpSel'))).sync;
  check(
    'turning scroll sync on reloads nothing and is saved',
    syncOn.sync.scroll && !syncOn.sync.act && savedSync.scroll && all(counts(SHARED), 1),
    JSON.stringify({ state: syncOn.sync, savedSync }),
  );
  await wheel(0, 1500);
  const down = await tops();
  check(
    'a real wheel in one frame brings the same section to the top of every frame',
    down[0].y > 0 && down.every((s) => s.top === down[0].top) && new Set(down.map((s) => s.y)).size === 3,
    JSON.stringify(down),
  );
  await wheel(2, -600);
  const up = await tops();
  check('any frame can lead the scroll', up[2].y < down[2].y && up.every((s) => s.top === up[2].top), JSON.stringify(up));
  await page.evaluate(() => window.__vpViewer.select({ sync: { scroll: false } }));
  await wheel(0, 900);
  const off = await tops();
  check(
    'with scroll sync off the other frames stay',
    off[0].y !== up[0].y && off[1].y === up[1].y && off[2].y === up[2].y,
    JSON.stringify(off),
  );
  await page.evaluate(() => window.__vpViewer.scrollAll(0));
};

const innerScroll = async ({ page, check, frameAt, wheelOver, areas }) => {
  await page.evaluate(() => window.__vpViewer.select({ sync: { scroll: true } }));
  await wheelOver(0, '.pane-list', 0, 300);
  await wheelOver(1, '.v-table__wrapper', 500, 0);
  const inner = await areas();
  const same = (key) => inner.every((s) => s[key] && s[key] === inner[0][key]);
  check(
    'an inner list and a sideways table bring the same row and column to the edge in every frame, the page stays',
    same('row') &&
      same('col') &&
      inner[0].row !== 'row 1' &&
      inner[0].col !== 'col 1' &&
      new Set(inner.map((s) => s.listTop)).size > 1 &&
      new Set(inner.map((s) => s.share)).size > 1 &&
      inner.every((s) => s.page === 0),
    JSON.stringify(inner),
  );
  await page.evaluate(() => window.__vpViewer.select({ sync: { scroll: false } }));
  await wheelOver(1, '.pane-list', 0, 400);
  await page.evaluate(() => window.__vpViewer.select({ sync: { scroll: true } }));
  const gap = await frameAt(0)
    .locator('.pane-list')
    .evaluate((el) => Math.round(el.getBoundingClientRect().top - document.querySelector('.tools').getBoundingClientRect().bottom + 12));
  await wheelOver(0, 'h2', 0, gap);
  const nudged = await areas();
  check(
    'a row of an inner list is not used to line up the page',
    nudged.every((s) => s.page > 0),
    JSON.stringify({ gap, nudged }),
  );
  await page.evaluate(() => window.__vpViewer.select({ sync: { scroll: false } }));
  await page.evaluate(() => window.__vpViewer.scrollAll(0));
};

module.exports = { pageScroll, innerScroll };
