const { quiet, openPage, closePage } = require('./pages.cjs');
const { fits, unsure, waitReady, loggedOut, runCases } = require('./cases.cjs');
const { report } = require('./report.cjs');

const warmUp = async (run) => {
  const { args, cfg, staticDir, cases, slots, ready } = run;
  if (args.warmup && (cfg.warmup ?? !staticDir)) {
    const t0 = Date.now();
    const paths = [...new Set(cases.map((c) => c.path))];
    const warmQueue = paths.slice();
    await Promise.all(
      Array.from({ length: Math.min(4, paths.length) }, async () => {
        const holder = {};
        await openPage(run, holder, slots[0][0]);
        while (warmQueue.length) {
          const target = warmQueue.shift();
          await holder.p.goto(cfg.baseUrl + target, { waitUntil: 'domcontentloaded' }).catch(() => {});
          await holder.p.waitForSelector(ready, { state: 'attached', timeout: 60000 }).catch(() => {});
          await quiet(run, holder.p, { timeout: 30000 });
        }
        await closePage(run, holder);
      }),
    );
    console.log(`warm-up: ${paths.length} paths in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }
};

const loginProbe = async (run) => {
  const { cfg, cases, slots, ready, browser } = run;
  if (cfg.loginPath && cases.length) {
    const t0 = Date.now();
    const holder = {};
    await openPage(run, holder, slots[0][0]);
    await holder.p.goto(cfg.baseUrl + (cfg.probePath ?? cases[0].path), { waitUntil: 'domcontentloaded' });
    const probe = await waitReady(run, holder.p, ready, 0).then(
      (ok) => (ok ? 'ready' : 'api failed'),
      () => 'timeout',
    );
    const expired = loggedOut(run, holder.p);
    await closePage(run, holder);
    if (expired) {
      run.closing = true;
      await browser.close();
      console.error('not logged in: refresh the storage state, then rerun');
      process.exit(3);
    }
    console.log(`login probe: ${probe} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }
};

const runLanes = async (run) => {
  const { frames, groups, slots, results } = run;
  const contexts = slots[0];
  const span = groups.map(() => ({ left: frames.length, start: null, end: 0, rows: [] }));
  const finish = (gi, t0, t1, rows = []) => {
    const s = span[gi];
    s.rows.push(...rows);
    if (t0 != null) {
      s.start = s.start == null ? t0 : Math.min(s.start, t0);
      s.end = Math.max(s.end, t1);
    }
    if (--s.left === 0) report(groups[gi], s.start == null ? 0 : (s.end - s.start) / 1000, s.rows);
  };
  await Promise.all(
    frames.map(async (f, i) => {
      const holder = { p: null, openMs: null };
      for (const [gi, g] of groups.entries()) {
        const mine = g.filter((c) => fits(c, f));
        if (!mine.length || run.stopReason) {
          finish(gi);
          continue;
        }
        const t0 = Date.now();
        const rows = [];
        await runCases(run, holder, f, contexts[i], mine, (row) => {
          rows.push(row);
          results.push(row);
        });
        finish(gi, t0, Date.now(), rows);
      }
      await closePage(run, holder);
    }),
  );
};

const runQueue = async (run) => {
  const { frames, groups, slots, results } = run;
  const queue = groups.slice();
  await Promise.all(
    slots.map(async (contexts) => {
      while (queue.length && !run.stopReason) {
        const g = queue.shift();
        const t0 = Date.now();
        const rows = [];
        await Promise.all(
          frames.map(async (f, i) => {
            const mine = g.filter((c) => fits(c, f));
            if (!mine.length) return;
            const holder = { p: null, openMs: null };
            await runCases(run, holder, f, contexts[i], mine, (row) => {
              rows.push(row);
              results.push(row);
            });
            await closePage(run, holder);
          }),
        );
        report(g, (Date.now() - t0) / 1000, rows);
      }
    }),
  );
};

const redoRows = async (run, redo) => {
  const { frames, cases, slots, results } = run;
  const byFrame = new Map();
  for (const r of redo) {
    const i = frames.findIndex((f) => f.key === r.frame);
    if (!byFrame.has(i)) byFrame.set(i, []);
    byFrame.get(i).push(cases.find((c) => c.name === r.case));
  }
  await Promise.all(
    [...byFrame].map(async ([i, list]) => {
      const holder = { p: null, openMs: null };
      for (const c of list) {
        await runCases(run, holder, frames[i], slots[0][i], [c], (row) => {
          row.rerun = true;
          const at = results.findIndex((r) => r.case === row.case && r.frame === row.frame);
          if (at < 0) results.push(row);
          else if (!row.error || results[at].error) results[at] = row;
          else results[at].rerunError = row.error;
        });
      }
      await closePage(run, holder);
    }),
  );
};
const rerunUnsure = async (run) => {
  const { args, results, badEntries } = run;
  const rerun = { rows: 0, s: 0, stillUnsure: 0 };
  if (args.rerun && !run.stopReason) {
    const redo = results.filter(unsure);
    if (redo.length) {
      const t0 = Date.now();
      for (const evict of [...badEntries]) evict();
      await redoRows(run, redo);
      rerun.rows = redo.length;
      rerun.s = Number(((Date.now() - t0) / 1000).toFixed(1));
      rerun.stillUnsure = results.filter((r) => (r.rerun || r.rerunError) && unsure(r)).length;
      rerun.keptOriginal = results.filter((r) => r.rerunError).length;
      console.log(`rerun: ${rerun.rows} unsure rows in ${rerun.s} s, still unsure ${rerun.stillUnsure}`);
    }
  }
  return rerun;
};

module.exports = { warmUp, loginProbe, runLanes, runQueue, rerunUnsure };
