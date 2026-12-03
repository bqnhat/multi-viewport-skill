const { sleep } = require('./env.cjs');

const replayedInput = async ({ page, check, frameAt, readFrames }) => {
  await page.evaluate(() => window.__vpViewer.select({ sync: { act: true } }));
  await frameAt(0).locator('#count').click();
  await frameAt(0).locator('#q').click();
  await page.keyboard.type('abc');
  await frameAt(0).locator('label').first().click();
  await sleep(1500);
  const acted = await readFrames();
  check(
    'a real click, typing and a label click are replayed once in every frame',
    acted.every((s) => s.count === '1' && s.q === 'abc' && s.mirror === 'abc' && s.agree),
    JSON.stringify(acted),
  );
  check(
    'the replayed frames name the last action',
    acted.slice(1).every((s) => /Agree/.test(s.note)),
    JSON.stringify(acted.map((s) => s.note)),
  );
  await frameAt(1).locator('#open').click();
  await sleep(1200);
  const opened = await readFrames();
  await page.keyboard.press('Escape');
  await sleep(1200);
  const closed = await readFrames();
  check(
    'a click opens the overlay everywhere and Escape closes it everywhere',
    opened.every((s) => s.overlay) && closed.every((s) => !s.overlay),
    JSON.stringify({ opened: opened.map((s) => s.overlay), closed: closed.map((s) => s.overlay) }),
  );
  await frameAt(2).locator('#wide').click();
  let wide = await readFrames();
  for (let i = 0; i < 80 && wide.slice(0, 2).some((s) => !/^missing/.test(s.note)); i++) {
    await sleep(100);
    wide = await readFrames();
  }
  check(
    'a control missing in a smaller frame is reported, not clicked elsewhere',
    wide[0].note === 'missing: button "Wide only"' && wide[1].note === 'missing: button "Wide only"' && wide.every((s) => s.count === '1'),
    JSON.stringify(wide.map((s) => s.note)),
  );
  await frameAt(0).locator('#iconlink').click();
  await sleep(1500);
  const icon = await page.evaluate(() =>
    window.__vpViewer
      .state()
      .cells.map((cell) => ({
        route: window.__vpViewer.ctx(cell.size).d.body.dataset.route,
        held: window.__vpViewer.report(cell.size).held.length,
      })),
  );
  check(
    'an icon link without text is matched by its href, not by order',
    icon.every((s) => s.route === '/icon-route' && s.held === 0),
    JSON.stringify(icon),
  );
};

const suggestions = async ({ page, check, frameAt, findState }) => {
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
  check(
    'picking a suggestion is replayed in every frame within 2.5 s and leaves no layer open',
    picked.every((s) => s.route === '/pick?x=ab%20two' && s.layers === 0) && pickMs < 2500,
    JSON.stringify({ pickMs, picked }),
  );
};

const missingControls = async ({ page, check, frameAt, extras, until, missing }) => {
  await frameAt(2).locator('.drop').nth(2).click();
  const third = await until(extras, (list) => missing(list, 'button "Drop"'), 4000);
  check(
    'a third row that only the wide frame has is reported missing, the single row of a narrow frame is not pressed',
    third.map((s) => s.drops).join() === '000,000,001' && missing(third, 'button "Drop"'),
    JSON.stringify(third.map((s) => [s.drops, s.note])),
  );
  await frameAt(2).locator('#ask').click();
  await frameAt(2).locator('.del-layer button').click();
  const deleted = await until(extras, (list) => missing(list, 'button "Delete"'), 6000);
  check(
    'a dialog button whose dialog is not open in a narrow frame is reported missing, the page button of the same name is not pressed',
    deleted.every((s) => s.del === '0') && missing(deleted, 'button "Delete"'),
    JSON.stringify(deleted.map((s) => [s.del, s.note])),
  );
  await frameAt(2).locator('#wide2').click();
  await frameAt(2).locator('[aria-label="Query2"]').click();
  await page.keyboard.type('abc');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+A');
  await page.keyboard.type('xyz');
  const searched = await until(extras, (list) => list.every((s) => s.q2 === 'xyz'), 6000);
  check(
    'a value typed before Enter is applied before that Enter, even with a newer value queued behind it',
    searched.every((s) => s.searches === 'abc' && s.q2 === 'xyz'),
    JSON.stringify(searched.map((s) => [s.searches, s.q2])),
  );
  await frameAt(0).locator('[aria-label="Name"]').click();
  await page.keyboard.press('Enter');
  await sleep(1500);
  const submitted = await extras();
  check(
    'Enter in a form with a submit button submits once in every frame',
    submitted.every((s) => s.name === '1'),
    JSON.stringify(submitted.map((s) => s.name)),
  );
};

module.exports = { replayedInput, suggestions, missingControls };
