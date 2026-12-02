const path = require('path');

const open = [['click', '#open']];
const hold = Number(process.env.VP_HOLD_MS || 0);
const held = hold ? [['wait', hold], ...open] : open;
module.exports = {
  baseUrl: 'http://localhost:4599',
  staticDir: path.join(__dirname, 'app'),
  apiOrigin: 'http://127.0.0.1:4598',
  assetOrigins: ['http://127.0.0.1:4597'],
  ready: '.main-content > *',
  out: process.env.VP_OUT,
  playwright: () => require(process.env.PLAYWRIGHT_MODULE || 'playwright'),
  sizes: [
    ['a', 360, 640],
    ['b', 390, 844],
  ],
  cases: [
    { name: 'c1', path: '/', steps: open },
    { name: 'c2', path: '/p2', steps: held },
    { name: 'c3', path: '/p3', steps: held },
  ],
  timeout: 8000,
  stgPauseMaxMs: 4000,
  stgRetryWindowMs: 8000,
  stgOutageMs: 15000,
  snapshotDir: process.env.VP_SNAP,
};
