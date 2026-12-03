const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const clock = { now: 0 };
const utilPath = require.resolve('./run/util.cjs');
const util = require(utilPath);
require.cache[utilPath].exports = {
  ...util,
  sleep: async (ms) => {
    clock.now += ms;
  },
};
const { fetchKey } = require('./run/traffic.cjs');
const { initState } = require('./run/setup.cjs');

const cfg = require(path.join(__dirname, 'selftest', 'selftest.config.cjs'));
const blocked = {
  fetch: async () => ({
    status: () => 200,
    headers: () => ({ 'content-type': 'text/html' }),
    body: async () => Buffer.from('<html>blocked</html>'),
  }),
};

const outageRun = async (assetProbeBetween) => {
  const realNow = Date.now;
  Date.now = () => clock.now;
  try {
    clock.now = 0;
    const run = { cfg, args: {}, started: 0 };
    initState(run);
    await fetchKey(run, blocked, '/api/get-a');
    const lastApiTrip = run.breaker.lastTrip;
    if (assetProbeBetween) {
      clock.now = lastApiTrip + 10000;
      await fetchKey(run, blocked, '/img/x.png', { asset: true });
    }
    clock.now = lastApiTrip + run.idleGap + 2000;
    await fetchKey(run, blocked, '/api/get-a').catch((error) => assert.equal(error.message, run.stopReason));
    return run;
  } finally {
    Date.now = realNow;
  }
};

test('a blocked asset probe keeps the outage clock running across a long API gap', async () => {
  const run = await outageRun(true);
  assert.match(run.stopReason ?? '', /^stg outage/);
});

test('with no probe at all during a long gap the outage clock still starts again', async () => {
  const run = await outageRun(false);
  assert.equal(run.stopReason, null);
  assert.ok(run.breaker.outageFrom > 0);
});
