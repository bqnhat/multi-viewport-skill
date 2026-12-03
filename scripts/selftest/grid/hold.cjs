const { sleep } = require('./env.cjs');

const focusHold = async ({ page, check, frameAt, findState, until }) => {
  const before = await findState();
  await frameAt(0).locator('#find').click();
  await sleep(1200);
  await page.keyboard.type('cd', { delay: 80 });
  const held = await until(findState, (list) => list.every((s) => s.value === 'cd' && s.options === 3), 4000);
  check(
    'the field of the acting frame gets no blur while the other frames open their own field',
    held.every((s) => s.value === 'cd' && s.options === 3) && held[0].blurs === before[0].blurs && held[0].focus,
    JSON.stringify({ before: before.map((s) => s.blurs), held }),
  );
  await page.evaluate(() => {
    const outside = document.createElement('button');
    outside.id = '__outside';
    outside.style.cssText = 'position:fixed;right:0;bottom:0;width:12px;height:12px;opacity:0;z-index:2147483647';
    document.body.appendChild(outside);
  });
  await page.locator('#__outside').click();
  const left = await until(findState, (list) => list.every((s) => s.options === 0), 2000);
  check(
    'clicking outside the frames ends the hold: every frame closes what depended on focus',
    left.every((s) => s.options === 0),
    JSON.stringify(left.map((s) => [s.options, s.focus])),
  );
  await sleep(1700);
  await frameAt(1).locator('input[placeholder="Keyword"]:visible').focus();
  await page.keyboard.type('zz', { delay: 80 });
  const moved = await until(findState, (list) => list.every((s) => s.value === 'cdzz' && s.options === 3), 4000);
  check(
    'focus that reaches another frame without a click makes that frame the acting one, and the earlier frame follows it',
    moved.every((s) => s.value === 'cdzz' && s.options === 3) && moved[1].focus && moved[1].trusted === held[1].trusted + 2,
    JSON.stringify(moved),
  );
  await page.evaluate(() => window.__vpViewer.select({ sync: { act: false } }));
  const released = await until(findState, (list) => list[0].options === 0 && list[2].options === 0, 2000);
  check(
    'turning Actions off releases the focus held in the other frames',
    released[0].options === 0 && released[2].options === 0 && released[1].options === 3,
    JSON.stringify(released.map((s) => s.options)),
  );
};

const modalCarouselPost = async ({ page, check, server, frameAt, areas, extras, until }) => {
  await page.evaluate(() => {
    window.__vpViewer.state().cells.forEach((cell) =>
      window.__vpViewer
        .ctx(cell.size)
        .d.querySelectorAll('.find-layer, .sugg')
        .forEach((el) => el.remove()),
    );
    return window.__vpViewer.select({ sync: { act: true } });
  });
  await frameAt(0).locator('#modal').click();
  await sleep(1200);
  await page.keyboard.type('mm', { delay: 80 });
  const modal = await until(extras, (list) => list.every((s) => s.modal === 'mm'), 4000);
  check(
    'a field the browser focuses by itself in another frame (showModal) does not take the keyboard',
    modal.every((s) => s.modal === 'mm') && modal.map((s) => s.modalTrusted).join() === '2,0,0',
    JSON.stringify(modal.map((s) => [s.modal, s.modalTrusted])),
  );
  await page.evaluate(() =>
    window.__vpViewer.state().cells.forEach((cell) =>
      window.__vpViewer
        .ctx(cell.size)
        .d.querySelectorAll('dialog')
        .forEach((el) => el.remove()),
    ),
  );
  await page.evaluate(() => window.__vpViewer.select({ sync: { scroll: true } }));
  await page.evaluate(() => window.__vpViewer.scrollAll(0));
  const colBefore = (await areas())[0].col;
  await frameAt(0).locator('.v-slide-group__next').click();
  await sleep(1500);
  const slid = await areas();
  const pressed = await page.evaluate(() =>
    window.__vpViewer.state().cells.map((cell) => window.__vpViewer.ctx(cell.size).d.querySelector('.v-slide-group__next').dataset.n),
  );
  check(
    'a carousel arrow is not pressed in the other frames while Scroll is on: they follow the scroll and show the same column',
    pressed.join() === '1,0,0' && slid[0].col !== colBefore && slid.every((s) => s.col === slid[0].col),
    JSON.stringify({ pressed, colBefore, cols: slid.map((s) => s.col) }),
  );
  await page.evaluate(() => window.__vpViewer.select({ sync: { scroll: false } }));
  await frameAt(0).locator('#post button').click();
  const posted = await until(extras, (list) => list.every((s) => s.posts === 1), 5000);
  check(
    'a plain form POST is blocked in the clicked frame and in every frame that replays the click',
    !server().paths['/api/update-form'] && posted.every((s) => s.posts === 1),
    JSON.stringify({ server: server().paths['/api/update-form'] ?? 0, blocked: posted.map((s) => [s.posts, s.note]) }),
  );
};

const queuedReplays = async ({ page, check, frameAt, readFrames }) => {
  await frameAt(2).locator('#wide3').click();
  await frameAt(2).locator('#count').click();
  await page.evaluate(() => window.__vpViewer.select({ sync: { act: false } }));
  await sleep(4000);
  const dropped = await readFrames();
  check(
    'replays still queued when Actions is turned off never run',
    dropped[2].count === '2' && dropped[0].count === '1' && dropped[1].count === '1',
    JSON.stringify(dropped.map((s) => [s.size, s.count, s.note])),
  );
};

module.exports = { focusHold, modalCarouselPost, queuedReplays };
