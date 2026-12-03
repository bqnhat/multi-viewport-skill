const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const contactLib = require('../viewport-contact.cjs');
const { unsure } = require('./cases.cjs');
const { sha1, cpuTimes } = require('./util.cjs');
const { PAGE_TOOLS_FILE } = require('./page-scripts.cjs');

const RUNNER = path.join(__dirname, '..', 'viewport-run.cjs');

const report = (group, secs, rows) => {
  for (const c of group) {
    const mine = rows.filter((r) => r.case === c.name);
    const tally = (k) => mine.filter((r) => (k === 'error' ? r.error : r.note === k)).length;
    const shared = group.length > 1 ? ` (${group.length} cases on one load, reused ${mine.filter((r) => r.reused).length})` : '';
    const n = mine.filter(unsure).length;
    console.log(
      `${c.name}: ${mine.length} frames in ${secs.toFixed(1)} s${shared}, open ${tally('open')}, not-open ${tally('NOT-OPEN')}, error ${tally('error')}${n ? `, unsure ${n}` : ''}`,
    );
  }
};

const runnerSha = () => {
  const hash = crypto.createHash('sha1');
  const modules = fs
    .readdirSync(__dirname)
    .filter((name) => name.endsWith('.cjs'))
    .sort()
    .map((name) => path.join(__dirname, name));
  for (const file of [RUNNER, ...modules, PAGE_TOOLS_FILE]) hash.update(fs.readFileSync(file));
  return hash.digest('hex').slice(0, 12);
};

const sortResults = (run) => {
  const { cases, frames, results } = run;
  const order = new Map(cases.map((c, i) => [c.name, i]));
  const frameOrder = new Map(frames.map((f, i) => [f.key, i]));
  const sortKey = (r) => order.get(r.case) * 1000 + frameOrder.get(r.frame);
  results.sort((x, y) => sortKey(x) - sortKey(y));
};
const writeContact = async (run) => {
  const { args, cfg, browser, out, configName, cases, frames, results } = run;
  let contact = null;
  if (args.shots && args.contact && cfg.contact !== false) {
    const t0 = Date.now();
    contact = await contactLib
      .write({
        browser,
        out,
        title: cfg.contactTitle ?? configName,
        cases,
        frames,
        rows: results,
        scale: cfg.contactScale,
        problemsOf: cfg.problems,
        unsure,
      })
      .then(
        (made) => ({
          html: made.html,
          sheet: made.sheet,
          images: made.images.length,
          ...made.count,
          s: Number(((Date.now() - t0) / 1000).toFixed(1)),
        }),
        (error) => ({ error: String(error.message).split('\n')[0].slice(0, 200) }),
      );
    console.log(
      contact.error
        ? `contact sheet failed: ${contact.error}`
        : `contact sheet: ${contact.images} cases in ${contact.s} s, ${contact.sheet ?? contact.html}`,
    );
  }
  return contact;
};
const writeFiles = (run) => {
  const { cfg, out, results, trail } = run;
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 1));
  fs.writeFileSync(path.join(out, 'stg-trail.txt'), trail.join('\n') + '\n');
  fs.writeFileSync(
    path.join(out, 'summary.txt'),
    results.map((r) => (cfg.summarize ? cfg.summarize(r) : `${r.case} ${r.frame} ${r.error ?? r.note ?? ''}`)).join('\n') + '\n',
  );
};
const saveSnapshot = (run) => {
  const { args, snap } = run;
  const stopReason = run.stopReason;
  let snapNote = null;
  if (snap?.mode === 'record') {
    const missing = snap.missing();
    if (stopReason) snapNote = `not saved: the run stopped (${stopReason})`;
    else if (args.only || args.sizes || args.frames) snapNote = 'not saved: --only, --sizes or --frames recorded only part of the audit';
    else if (missing.length)
      snapNote = `not saved: ${missing.length} requests have no recorded answer (${missing
        .slice(0, 3)
        .map((k) => k.split(' ').slice(0, 2).join(' '))
        .join(', ')})`;
    else {
      try {
        snap.save();
        snapNote = 'saved';
      } catch (error) {
        snapNote = `save failed: ${error.message}`;
      }
    }
  }
  return snapNote;
};
const stgSummary = (run) => {
  const { stg, stgCap, stgBudget, stgRate, breaker, endpoints } = run;
  const top = [...endpoints]
    .sort((x, y) => y[1].ms - x[1].ms)
    .slice(0, 10)
    .map(([p, e]) => `${p} ${e.fetches}/${e.attempts} ${e.ms}ms`);
  return {
    ...stg,
    cap: stgCap,
    budget: stgBudget,
    rate: stgRate,
    breaker: {
      opens: breaker.opens,
      probes: breaker.probes,
      openS: Number(((breaker.openMs + (breaker.open ? Date.now() - breaker.openedAt : 0)) / 1000).toFixed(1)),
    },
    top,
  };
};
const cpuSummary = (run) => {
  const { cpuStart, runnerCpuStart } = run;
  const cpuEnd = cpuTimes();
  const runnerCpu = process.cpuUsage(runnerCpuStart);
  return {
    avgBusy: Number((1 - (cpuEnd.idle - cpuStart.idle) / Math.max(1, cpuEnd.total - cpuStart.total)).toFixed(2)),
    maxBusy: Number(run.cpuMax.toFixed(2)),
    runnerS: Number(((runnerCpu.user + runnerCpu.system) / 1e6).toFixed(1)),
  };
};
const summaryOf = (run, { mainS, rerun, browserVersion, contact, snapNote }) => {
  const {
    args,
    cfg,
    cases,
    groups,
    lanes,
    frames,
    results,
    started,
    stats,
    extCap,
    ext,
    pageStats,
    images,
    configPath,
    staticDir,
    stamp,
    snap,
    failures,
    blocked,
    out,
  } = run;
  const cpu = cpuSummary(run);
  return {
    cases: cases.length,
    groups: groups.length,
    reuse: !!(args.reuse || cfg.reuse),
    fast: !!args.fast,
    lanes,
    frames: frames.length,
    captures: results.length,
    errors: results.filter((r) => r.error).length,
    notOpen: results.filter((r) => r.note === 'NOT-OPEN').length,
    apiUnsure: results.filter(unsure).length,
    gateTimeout: results.filter((r) => r.gateTimeout).length,
    readyMiss: results.filter((r) => r.readyMiss).length,
    totalS: ((Date.now() - started) / 1000).toFixed(1),
    mainS: mainS.toFixed(1),
    rerun,
    stopped: run.stopReason,
    api: stats,
    stg: stgSummary(run),
    external: { cap: extCap, attempts: ext.attempts, bad: ext.bad },
    pages: pageStats,
    cpu,
    browser: browserVersion,
    images: Object.fromEntries([...images].sort((x, y) => y[1] - x[1])),
    sha: { runner: runnerSha(), config: sha1(configPath), dist: staticDir ? sha1(path.join(staticDir, 'index.html')) : null },
    stamp: stamp ? { head: stamp.head.slice(0, 9), mode: stamp.mode } : null,
    snapshot: snap ? { ...snap.summary(), note: snapNote } : { mode: 'live' },
    contact,
    failures: Object.fromEntries(failures),
    blocked: [...new Set(blocked.map((b) => `${b.method} ${b.path}`))],
    out,
  };
};
const finish = async (run, { mainS, rerun }) => {
  const { browser } = run;
  const browserVersion = browser.version();
  run.closing = true;
  sortResults(run);
  const contact = await writeContact(run);
  await browser.close();
  clearInterval(run.cpuTimer);
  writeFiles(run);
  const snapNote = saveSnapshot(run);
  const summary = summaryOf(run, { mainS, rerun, browserVersion, contact, snapNote });
  console.log(JSON.stringify(summary));
  if (run.stopReason) process.exitCode = run.stopReason === 'not logged in' ? 3 : 4;
  else if (Object.keys(summary.snapshot.misses ?? {}).length || (snapNote && snapNote !== 'saved')) process.exitCode = 6;
};

module.exports = { report, finish };
