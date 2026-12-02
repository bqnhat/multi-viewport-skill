const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const list = (value, fallback) => (value ? value.split(',').map((s) => s.trim()).filter(Boolean) : fallback);
const SOURCES = list(process.env.VP_STAMP_SOURCES, ['src', 'public', 'index.html', 'package.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock']);
const PREBUILT = list(process.env.VP_STAMP_PREBUILT, []).map((pair) => {
  const [source, dist] = pair.split(':');
  return { source, dist };
});
const FILE = 'vp-stamp.json';

const bundle = (dir) =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile() && /\.(c|m)?js$|\.css$/.test(d.name))
    .map((d) => path.join(dir, d.name));
const mtimes = (files) => files.map((f) => fs.statSync(f).mtimeMs);

function compute(worktree, sources = SOURCES) {
  const git = (...args) => execFileSync('git', ['-C', worktree, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const present = sources.filter((s) => fs.existsSync(path.join(worktree, s)));
  const hash = crypto.createHash('sha1');
  hash.update(git('diff', 'HEAD', '--', ...present));
  for (const file of git('ls-files', '--others', '--exclude-standard', '-z', '--', ...present).split('\0').filter(Boolean)) {
    hash.update(`${file}\0`);
    try {
      hash.update(fs.readFileSync(path.join(worktree, file)));
    } catch {}
  }
  const prebuilt = {};
  for (const { dist } of PREBUILT) {
    const dir = path.join(worktree, dist);
    if (!fs.existsSync(dir)) continue;
    const h = crypto.createHash('sha1');
    for (const file of bundle(dir).sort()) {
      const st = fs.statSync(file);
      h.update(`${path.relative(dir, file)}\0${st.size}\0${st.mtimeMs}\0`);
    }
    prebuilt[dist] = h.digest('hex');
  }
  return { worktree: path.resolve(worktree), head: git('rev-parse', 'HEAD').trim(), sources: present, changes: hash.digest('hex'), prebuilt };
}

function stalePrebuilt(worktree, appDist) {
  const git = (...args) => execFileSync('git', ['-C', worktree, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const stale = [];
  const appBuilt = appDist && fs.existsSync(path.join(appDist, 'index.html')) ? fs.statSync(path.join(appDist, 'index.html')).mtimeMs : null;
  for (const { source, dist } of PREBUILT) {
    const distDir = path.join(worktree, dist);
    if (!fs.existsSync(path.join(worktree, source))) continue;
    const files = fs.existsSync(distDir) ? bundle(distDir) : [];
    if (!files.length) {
      stale.push(`${dist} has no bundle`);
      continue;
    }
    const built = Math.min(...mtimes(files));
    if (appBuilt != null && appBuilt < Math.max(...mtimes(files))) stale.push(`${dist} was rebuilt after ${appDist}`);
    const newer = git('ls-files', '-co', '--exclude-standard', '-z', '--', source)
      .split('\0')
      .filter((f) => f && !f.startsWith(`${dist}/`))
      .filter((f) => {
        try {
          return fs.statSync(path.join(worktree, f)).mtimeMs > built;
        } catch {
          return false;
        }
      });
    if (newer.length) stale.push(`${source} changed after ${dist} was built (${newer.slice(0, 3).join(', ')}${newer.length > 3 ? ', …' : ''})`);
  }
  return stale;
}

function check(distDir) {
  const file = path.join(distDir, FILE);
  if (!fs.existsSync(file)) return { stamp: null, stale: false, reason: null };
  const stamp = JSON.parse(fs.readFileSync(file, 'utf8'));
  let now;
  try {
    now = compute(stamp.worktree, stamp.sources);
  } catch (error) {
    return { stamp, stale: true, reason: `cannot read ${stamp.worktree}: ${String(error.message).split('\n')[0]}` };
  }
  const reasons = [];
  if (now.head !== stamp.head) reasons.push(`HEAD moved from ${stamp.head.slice(0, 9)} to ${now.head.slice(0, 9)}`);
  if (now.changes !== stamp.changes) reasons.push('uncommitted or untracked sources changed');
  for (const [dist, digest] of Object.entries(stamp.prebuilt ?? {})) if (now.prebuilt[dist] !== digest) reasons.push(`${dist} was rebuilt`);
  return { stamp, stale: reasons.length > 0, reason: reasons.length ? `${distDir} was built from ${stamp.worktree}, and since then: ${reasons.join('; ')}` : null };
}

if (require.main === module) {
  const [worktree, distDir, mode] = process.argv.slice(2);
  if (!worktree || !distDir) throw new Error('usage: node viewport-stamp.cjs <worktree> <dist dir> [mode]');
  const stale = stalePrebuilt(worktree, distDir);
  if (stale.length) {
    console.error(`not stamped: ${stale.join('; ')}. Rebuild it, then build the app again.`);
    process.exit(5);
  }
  const stamp = { ...compute(worktree), mode: mode ?? null, builtAt: new Date().toISOString() };
  fs.writeFileSync(path.join(distDir, FILE), JSON.stringify(stamp, null, 1));
  console.log(JSON.stringify({ head: stamp.head, changes: stamp.changes.slice(0, 12), prebuilt: Object.keys(stamp.prebuilt), mode: stamp.mode }));
}

module.exports = { compute, check, stalePrebuilt, FILE };
