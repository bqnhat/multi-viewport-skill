const { sleep } = require('./env.cjs');

const fieldButtons = async ({ page, check, frameAt, wheel, extras, until }) => {
  await frameAt(0).locator('[aria-label="Boxes"]').click();
  await frameAt(0).locator('.plus').click();
  const stepped = await until(extras, (list) => list.every((s) => s.boxes === '1'), 4000);
  check(
    'a click into a field focuses it in every frame, so a button shown only while it is focused can be pressed everywhere',
    stepped.every((s) => s.boxes === '1' && s.plus),
    JSON.stringify(stepped.map((s) => [s.boxes, s.plus, s.note])),
  );
  await frameAt(0)
    .locator('.step')
    .click({ position: { x: 4, y: 8 } });
  await frameAt(0).locator('.plus').click();
  const kept = await until(extras, (list) => list.every((s) => s.boxes === '2'), 4000);
  check(
    'a click that blurs the field between mousedown and click is replayed in that order, so what the app keeps open stays open everywhere',
    kept.every((s) => s.boxes === '2' && s.plus),
    JSON.stringify(kept.map((s) => [s.boxes, s.plus, s.note])),
  );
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
      wheeled.every((s, i) => s.plus && s.boxBlurs === focused[i].boxBlurs) &&
        pressed.every((s) => s.boxes === pressed[0].boxes && s.plus && !/^missing/.test(s.note)) &&
        typed.every((s) => s.boxes === pressed[0].boxes + '7' && s.plus),
      JSON.stringify({
        wheeled: wheeled.map((s) => [s.plus, s.boxBlurs]),
        before: focused.map((s) => s.boxBlurs),
        pressed: pressed.map((s) => [s.boxes, s.plus, s.note]),
        typed: typed.map((s) => s.boxes),
      }),
    );
    await frameAt(0).locator('[aria-label="Boxes"]').fill('2');
  }
};

const handOver = async ({ page, check, frameAt, extras, until }) => {
  await page.evaluate(() => window.__vpViewer.select({ sync: { scroll: false } }));
  await frameAt(1).locator('[aria-label="Boxes"]').click();
  const taken = await until(extras, (list) => list.every((s) => s.plus), 3000);
  await frameAt(1).locator('.plus').click();
  const other = await until(extras, (list) => list.every((s) => s.boxes === '3'), 4000);
  check(
    'a click in another frame makes that frame the one the others copy',
    taken.every((s) => s.plus) && other.every((s) => s.boxes === '3' && s.plus),
    JSON.stringify({ taken: taken.map((s) => s.plus), other: other.map((s) => [s.boxes, s.plus, s.note]) }),
  );
  await frameAt(0).locator('.plus').click();
  const direct = await until(extras, (list) => list.every((s) => s.boxes === '4'), 4000);
  check(
    'a button shown by the copied focus can be pressed directly in a frame that only has the copy',
    direct.every((s) => s.boxes === '4' && s.plus),
    JSON.stringify(direct.map((s) => [s.boxes, s.plus, s.note])),
  );
  check(
    'the frame that hands its focus over sees no blur of its own field',
    direct[1].realBlurs === other[1].realBlurs && direct[0].focus === 'Boxes',
    JSON.stringify({ before: other.map((s) => [s.realBlurs, s.focus]), after: direct.map((s) => [s.realBlurs, s.focus]) }),
  );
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
  check(
    'a frame without the focus the acting frame already has gets it before the next click is replayed',
    healed.every((s) => s.boxes === '5' && s.plus),
    JSON.stringify(healed.map((s) => [s.boxes, s.plus, s.note])),
  );
};

const hoverAndToggle = async ({ check, frameAt, extras, until }) => {
  await frameAt(0).locator('label[for="t"]').click();
  const toggled = await until(extras, (list) => list.every((s) => s.toggle), 4000);
  check(
    'a checkbox hidden behind its label is replayed',
    toggled.every((s) => s.toggle),
    JSON.stringify(toggled.map((s) => [s.toggle, s.note])),
  );
  await frameAt(0).locator('[aria-label="Boxes"]').hover();
  const hovered = await until(extras, (list) => list.every((s) => s.plus), 3000);
  await frameAt(0).locator('.plus').click();
  const hoverPressed = await until(extras, (list) => list.every((s) => s.boxes === String(Number(hovered[0].boxes) + 1)), 4000);
  await frameAt(0).locator('label[for="t"]').hover();
  const unhovered = await until(extras, (list) => list.every((s) => !s.plus), 3000);
  check(
    'a button shown only while the pointer is over its field appears in every frame, can be pressed without focusing the field, and goes when the pointer leaves',
    hovered.every((s) => s.plus && s.boxes === hovered[0].boxes) &&
      hoverPressed.every((s) => s.boxes === String(Number(hovered[0].boxes) + 1) && s.plus) &&
      unhovered.every((s) => !s.plus),
    JSON.stringify({
      hovered: hovered.map((s) => [s.boxes, s.plus]),
      pressed: hoverPressed.map((s) => [s.boxes, s.plus, s.note]),
      left: unhovered.map((s) => s.plus),
    }),
  );
};

const scrollbarPress = async ({ page, check, frameAt, extras, until }) => {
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
};

const touchInput = async ({ page, check, frameAt, extras, until }) => {
  await frameAt(0).locator('[aria-label="Boxes"]').click();
  const retyping = await until(extras, (list) => list.every((s) => s.plus), 3000);
  const cdp = await page.context().newCDPSession(page);
  await page.evaluate(() => {
    const w = window.__vpViewer.ctx(window.__vpViewer.state().cells[1].size).w;
    w.__touches = { down: 0, up: 0, cancel: 0 };
    for (const [type, slot] of [
      ['pointerdown', 'down'],
      ['pointerup', 'up'],
      ['pointercancel', 'cancel'],
    ])
      w.addEventListener(type, (event) => event.isTrusted && event.pointerType === 'touch' && (w.__touches[slot] += 1), true);
  });
  const touches = () => page.evaluate(() => ({ ...window.__vpViewer.ctx(window.__vpViewer.state().cells[1].size).w.__touches }));
  const pane = await page.locator('iframe').nth(1).boundingBox();
  await cdp.send('Input.synthesizeScrollGesture', {
    x: Math.round(pane.x + pane.width / 2),
    y: Math.round(pane.y + pane.height / 2),
    yDistance: -60,
    gestureSourceType: 'touch',
    speed: 400,
  });
  await sleep(900);
  const swiped = await extras();
  const swipe = await touches();
  check(
    'a touch scroll in another frame leaves the field being typed in, and its copies, as they are',
    swipe.down > 0 && swiped[0].focus === 'Boxes' && swiped.every((s, i) => s.plus && s.boxBlurs === retyping[i].boxBlurs),
    JSON.stringify({
      swipe,
      before: retyping.map((s) => [s.plus, s.boxBlurs, s.focus]),
      after: swiped.map((s) => [s.plus, s.boxBlurs, s.focus]),
    }),
  );
  await frameAt(1).locator('.plus').scrollIntoViewIfNeeded();
  await sleep(300);
  const tapAt = await frameAt(1).locator('.plus').boundingBox();
  await page.touchscreen.tap(tapAt.x + tapAt.width / 2, tapAt.y + tapAt.height / 2);
  const tapped = await until(extras, (list) => list.every((s) => s.boxes === String(Number(retyping[0].boxes) + 1)), 4000);
  const tap = await touches();
  check(
    'a tap in another frame still presses there and in every other frame',
    tap.up > swipe.up && tapped.every((s) => s.boxes === String(Number(retyping[0].boxes) + 1) && s.plus),
    JSON.stringify({ tap, tapped: tapped.map((s) => [s.boxes, s.plus, s.note, s.focus]) }),
  );
  await cdp.detach();
};

const checkboxAndEscape = async ({ page, check, frameAt, extras, until }) => {
  await page.evaluate(() => window.__vpViewer.select({ sync: { act: false } }));
  await frameAt(1).locator('#agree').click();
  await page.evaluate(() => window.__vpViewer.select({ sync: { act: true } }));
  await frameAt(0).locator('#agree').click();
  await sleep(1200);
  const agreed = await extras();
  check(
    'a checkbox takes the state of the acting frame instead of a blind toggle',
    agreed.every((s) => s.agree === agreed[0].agree),
    JSON.stringify(agreed.map((s) => s.agree)),
  );
  await frameAt(2).locator('#open').click();
  await until(extras, (list) => list.every((s) => s.overlay), 3000);
  await frameAt(2).getByRole('button', { name: 'Print' }).click();
  await page.keyboard.press('Escape');
  const escaped = await until(extras, (list) => list.every((s) => !s.overlay), 6000);
  check(
    'Escape with the focus on a control the other frames do not have still closes the overlay everywhere',
    escaped.every((s) => !s.overlay),
    JSON.stringify(escaped.map((s) => [s.overlay, s.note])),
  );
};

module.exports = { fieldButtons, handOver, hoverAndToggle, scrollbarPress, touchInput, checkboxAndEscape };
