const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const mode = process.env.MODE || 'ok';
const blockMs = Number(process.env.BLOCK_MS || 6000);
const statsFile = path.join(process.env.STATS_DIR || __dirname, `server-${process.env.TAG || mode}.json`);
const stats = { mode, requests: 0, api: 0, img: 0, html: 0, posts: 0, preflights: 0, wsUpgrades: 0, wsMessages: 0, paths: {} };
let first = 0;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const save = () => fs.writeFileSync(statsFile, JSON.stringify(stats));

const blocked = () => {
  if (mode === 'down') return true;
  if (mode !== 'flaky') return false;
  if (!first) first = Date.now();
  return Date.now() - first < blockMs;
};

const handler = (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'OPTIONS') {
    stats.preflights++;
    save();
    res.writeHead(204, {
      'access-control-allow-origin': req.headers.origin || '*',
      'access-control-allow-headers': req.headers['access-control-request-headers'] || '*',
      'access-control-allow-methods': 'GET, POST',
      'access-control-max-age': '600',
    });
    return res.end();
  }
  stats.requests++;
  stats.paths[url.pathname] = (stats.paths[url.pathname] ?? 0) + 1;
  if (req.method !== 'GET') stats.posts++;
  const cors = { 'access-control-allow-origin': req.headers.origin || '*', 'access-control-expose-headers': 'date' };
  if (blocked()) {
    stats.html++;
    save();
    res.writeHead(200, { 'content-type': 'text/html', ...cors });
    return res.end('<!doctype html><html><body>blocked</body></html>');
  }
  if (url.pathname.startsWith('/img/')) {
    stats.img++;
    save();
    if (url.pathname.includes('missing')) {
      res.writeHead(404, { 'content-type': 'text/plain', ...cors });
      return res.end('not found');
    }
    res.writeHead(200, { 'content-type': 'image/png', ...(process.env.IMG_CACHE ? { 'cache-control': 'max-age=600' } : {}), ...cors });
    return res.end(png);
  }
  stats.api++;
  save();
  res.writeHead(200, { 'content-type': 'application/json', ...cors });
  res.end(JSON.stringify({ v: url.pathname.length }));
};
for (const port of [4598, 4597]) {
  const server = http.createServer(handler);
  server.on('upgrade', (req, socket) => {
    stats.wsUpgrades++;
    save();
    if (process.env.WS !== 'accept') return socket.destroy();
    const accept = crypto
      .createHash('sha1')
      .update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');
    const protocol = (req.headers['sec-websocket-protocol'] || '').split(',')[0].trim();
    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        'Sec-WebSocket-Accept: ' + accept,
        ...(protocol ? ['Sec-WebSocket-Protocol: ' + protocol] : []),
        '',
        '',
      ].join('\r\n'),
    );
    socket.write(Buffer.concat([Buffer.from([0x81, 5]), Buffer.from('hello')]));
    socket.on('error', () => {});
    socket.on('data', (chunk) => {
      for (let i = 0; i + 2 <= chunk.length; ) {
        const length = chunk[i + 1] & 0x7f;
        if ((chunk[i] & 0x0f) === 1) stats.wsMessages++;
        i += 2 + (chunk[i + 1] & 0x80 ? 4 : 0) + length;
      }
      save();
    });
  });
  server.listen(port, '127.0.0.1', () => {
    save();
    console.log(`fake api ${mode} on ${port}`);
  });
}
