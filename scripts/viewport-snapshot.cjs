const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(process.env.LOCALAPPDATA || path.join(require('os').homedir(), 'AppData', 'Local'), 'claude-viewport-api');

const stable = (value) => {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(value[k])}`)
      .join(',')}}`;
  return JSON.stringify(value);
};

const canonicalBody = (body) => {
  if (!body) return '';
  try {
    return stable(JSON.parse(body));
  } catch {
    return body;
  }
};

const keyOf = (method, rawUrl, body) => {
  const url = new URL(rawUrl);
  const search = [...url.searchParams].sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : x > y ? 1 : 0) : a < b ? -1 : 1));
  const query = search.length ? `?${new URLSearchParams(search)}` : '';
  return `${method} ${url.origin}${url.pathname}${query} ${canonicalBody(body)}`;
};

const insideGit = (dir) => {
  try {
    execFileSync('git', ['-C', dir, 'rev-parse', '--is-inside-work-tree'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

function open({ mode, name, origin, ttlMs = 2 * 60 * 60 * 1000, dir }) {
  if (!['record', 'replay'].includes(mode)) return null;
  const base = dir ?? path.join(ROOT, new URL(origin).host.replace(/[^\w.-]+/g, '_'), name.replace(/[^\w.-]+/g, '_'));
  fs.mkdirSync(base, { recursive: true });
  if (insideGit(base)) throw new Error(`snapshot dir ${base} is inside a git work tree; refusing to store API data there`);
  const file = path.join(base, 'snapshot.json');
  const entries = new Map();
  let recordedAt = null;
  if (mode === 'replay') {
    if (!fs.existsSync(file)) throw new Error(`no snapshot at ${file}; run once with --api record`);
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    recordedAt = data.recordedAt;
    const age = Date.now() - Date.parse(recordedAt);
    if (age > ttlMs)
      throw new Error(
        `snapshot is ${Math.round(age / 60000)} min old (limit ${Math.round(ttlMs / 60000)} min); run again with --api record`,
      );
    for (const e of data.entries)
      entries.set(e.key, { status: e.status, headers: { 'content-type': e.contentType }, body: Buffer.from(e.body, 'base64'), bad: false });
  }
  const misses = new Map();
  const wanted = new Set();
  return {
    mode,
    file,
    keyOf: (req) => keyOf(req.method(), req.url(), req.postData()),
    want(key) {
      wanted.add(key);
    },
    missing: () => [...wanted].filter((key) => !entries.has(key)),
    get(key) {
      const hit = entries.get(key);
      if (!hit) misses.set(key.split(' ').slice(0, 2).join(' '), (misses.get(key.split(' ').slice(0, 2).join(' ')) ?? 0) + 1);
      return hit ?? null;
    },
    put(key, hit) {
      if (mode === 'record' && !hit.transient && !entries.has(key)) entries.set(key, hit);
    },
    save() {
      if (mode !== 'record' || !entries.size) return;
      recordedAt = new Date().toISOString();
      const list = [...entries].map(([key, h]) => ({
        key,
        status: h.status,
        contentType: h.headers['content-type'],
        body: Buffer.from(h.body).toString('base64'),
      }));
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ recordedAt, origin, name, entries: list }));
      fs.renameSync(tmp, file);
    },
    summary() {
      const ageS = recordedAt ? Math.round((Date.now() - Date.parse(recordedAt)) / 1000) : null;
      return { mode, entries: entries.size, ageS, misses: Object.fromEntries(misses) };
    },
  };
}

module.exports = { open, keyOf, ROOT };
