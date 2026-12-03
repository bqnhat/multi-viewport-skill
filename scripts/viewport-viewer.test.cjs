const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const { join, partNames, TARGET } = require('./viewer/build.cjs');

test('viewport-viewer.js is the join of the parts in scripts/viewer', () => {
  assert.ok(partNames().length > 1);
  assert.deepStrictEqual(
    partNames().filter((name) => !/^\d\d-[\w-]+\.js$/.test(name)),
    [],
  );
  assert.strictEqual(fs.readFileSync(TARGET, 'utf8'), join(), 'stale: run node scripts/viewer/build.cjs');
});

test('the joined viewer is one function expression', () => {
  assert.strictEqual(typeof (0, eval)(join().trim()), 'function');
});
