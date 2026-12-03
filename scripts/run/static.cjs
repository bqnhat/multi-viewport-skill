const fs = require('fs');
const path = require('path');

const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain',
  '.webmanifest': 'application/manifest+json',
};
const serveStatic = async (run, route) => {
  const { staticDir, staticFiles } = run;
  const pathname = decodeURIComponent(new URL(route.request().url()).pathname);
  const root = path.resolve(staticDir);
  let file = path.resolve(root, `.${pathname}`);
  if (!file.startsWith(root) || !fs.existsSync(file) || !fs.statSync(file).isFile()) file = path.join(root, 'index.html');
  if (!staticFiles.has(file)) staticFiles.set(file, fs.readFileSync(file));
  return route.fulfill({
    status: 200,
    headers: { 'content-type': mime[path.extname(file)] ?? 'application/octet-stream' },
    body: staticFiles.get(file),
  });
};

module.exports = { serveStatic };
