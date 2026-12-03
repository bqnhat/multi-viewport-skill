const test = require('node:test');
const assert = require('node:assert/strict');
const { verdict, build } = require('./viewport-contact.cjs');

const frames = [
  { key: '360x800-bars', device: 'Android', mode: 'bars', size: '360x800', width: 360, height: 720 },
  { key: '375x667-bars', device: 'iPhone <SE>', mode: 'bars', size: '375x667', width: 375, height: 548 },
  { key: '360x800-screen', device: 'Android', mode: 'screen', size: '360x800', width: 360, height: 800 },
];
const unsure = (r) => !!(r.apiBad || r.gateTimeout);

test('verdict is ok for a clean row', () => {
  assert.deepEqual(verdict({ note: 'open', hScroll: 0, vh: [] }, { unsure }), { state: 'ok', problems: [] });
});

test('verdict lists every built-in problem', () => {
  const v = verdict({ note: 'NOT-OPEN', hScroll: 12, vh: [{ value: '90vh', overflowOnPhone: 40 }] });
  assert.equal(v.state, 'ng');
  assert.deepEqual(v.problems, ['not open', 'h-scroll 12px', '90vh overflows 40px on a phone']);
});

test('verdict reports an error row as ng', () => {
  assert.deepEqual(verdict({ error: 'ready timeout: #app > *' }).problems, ['error: ready timeout: #app > *']);
});

test('verdict adds the config problems, as a string or a list', () => {
  assert.deepEqual(verdict({}, { problemsOf: () => 'Agree cut 12px' }).problems, ['Agree cut 12px']);
  assert.deepEqual(verdict({}, { problemsOf: () => ['a', 'b'] }).problems, ['a', 'b']);
  assert.equal(verdict({}, { problemsOf: () => null }).state, 'ok');
  assert.equal(verdict({}, { problemsOf: () => [] }).state, 'ok');
});

test('an unsure row is never ok, and ng wins over unsure', () => {
  assert.equal(verdict({ apiBad: true }, { unsure }).state, 'unsure');
  assert.equal(verdict({ apiBad: true, hScroll: 3 }, { unsure }).state, 'ng');
});

test('build makes one section per case and one figure per measured frame', () => {
  const cases = [
    { name: 'dialog one', path: '/home' },
    { name: 'phone-only', path: '/list' },
    { name: 'not-run', path: '/x' },
  ];
  const rows = [
    { case: 'dialog one', frame: '360x800-bars', note: 'open', hScroll: 0 },
    { case: 'dialog one', frame: '375x667-bars', note: 'open', hScroll: 8 },
    { case: 'dialog one', frame: '360x800-screen', note: 'open', hScroll: 0, gateTimeout: true },
    { case: 'phone-only', frame: '360x800-bars', error: 'not found: <button>' },
  ];
  const { html, count, cases: made } = build({ title: 'T & <t>', cases, frames, rows, unsure });
  assert.equal(made, 2);
  assert.deepEqual(count, { ok: 1, ng: 2, unsure: 1 });
  assert.equal(html.match(/<section /g).length, 2);
  assert.equal(html.match(/<figure /g).length, 4);
  assert.ok(html.includes('src="shots/dialog_one/360x800-bars.png" width="180" height="360"'));
  assert.ok(html.includes('src="shots/phone-only/360x800-bars-error.png"'));
  assert.ok(html.includes('NG: h-scroll 8px'));
  assert.ok(html.includes('UNSURE: API answer missing or page not settled'));
  assert.ok(html.includes('NG: error: not found: &lt;button&gt;'));
  assert.ok(html.includes('iPhone &lt;SE&gt;'));
  assert.ok(html.includes('<title>T &amp; &lt;t&gt;</title>'));
  assert.ok(html.includes('<h3>Browser bars shown</h3>') && html.includes('<h3>Full screen</h3>'));
  assert.ok(!html.includes('not-run'));
});

test('build shows a placeholder when the screenshot file is missing', () => {
  const { html } = build({
    title: 't',
    cases: [{ name: 'c', path: '/' }],
    frames,
    rows: [{ case: 'c', frame: '360x800-bars', error: 'page crashed' }],
    hasShot: () => false,
    scale: 0.25,
  });
  assert.ok(html.includes('<div class="none" style="width:90px;height:180px">no screenshot</div>'));
  assert.ok(!html.includes('<img'));
});
