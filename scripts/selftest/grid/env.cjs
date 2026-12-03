const fs = require('fs');
const http = require('http');
const path = require('path');
const { pathToFileURL } = require('url');
const { playwright: loadPlaywright } = require('../selftest.config.cjs');

const SELFTEST = path.join(__dirname, '..');
const PORT = 4599;
const SIZES = [
  ['a', 360, 640, 560, 620],
  ['b', 390, 844, 664, 797],
  ['c', 820, 1180, 1110, 1156],
];
const SHARED = ['/api/get-a', '/api/get-list', '/api/get-empty', '/api/get-json', '/api/get-b', '/api/search-c'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

const writeApp = async (appDir) => {
  fs.rmSync(appDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(appDir, 'node_modules'), { recursive: true });
  for (const name of ['index.html', 'app.js']) fs.copyFileSync(path.join(SELFTEST, 'app4', name), path.join(appDir, name));
  const { writeViewerHost } = await import(pathToFileURL(path.join(SELFTEST, '..', 'viewer-host.mjs')).href);
  writeViewerHost(appDir, { hook: path.join(SELFTEST, '..', 'write-block-hook.js') });
};

const serveApp = async (appDir) => {
  const web = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    let file = path.resolve(appDir, `.${pathname}`);
    if (!file.startsWith(appDir) || !fs.existsSync(file) || !fs.statSync(file).isFile()) file = path.join(appDir, 'index.html');
    const script = file.endsWith('.js');
    res.writeHead(200, { 'content-type': script ? 'text/javascript' : /\.html?$/.test(file) ? 'text/html' : 'text/plain' });
    setTimeout(() => res.end(fs.readFileSync(file)), script ? 150 : 0);
  });
  await new Promise((resolve) => web.listen(PORT, 'localhost', resolve));
  return web;
};

const openGrid = async (out, tag) => {
  const appDir = path.join(out, 'grid-app');
  const statsFile = path.join(out, `server-${tag}.json`);
  await writeApp(appDir);
  const web = await serveApp(appDir);
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, hasTouch: true });
  const checks = [];
  const server = () => JSON.parse(fs.readFileSync(statsFile, 'utf8'));
  const t = {
    out,
    page,
    checks,
    server,
    read: (name) => fs.readFileSync(path.join(appDir, 'node_modules', 'vp-viewer', name), 'utf8'),
    check: (name, ok, detail) => checks.push([name, !!ok, detail]),
    counts: (paths) => paths.map((p) => server().paths[p] ?? 0),
    all: (list, n) => list.every((x) => x === n),
    close: async () => {
      await browser.close();
      web.close();
    },
  };
  return t;
};

module.exports = { PORT, SHARED, sleep, boot, start, openGrid };
