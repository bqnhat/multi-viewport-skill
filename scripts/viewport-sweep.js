((cfg = {}) => {
  const viewer = window.__vpViewer;
  if (!viewer) return { started: false, reason: 'run viewport-viewer.js in this tab first' };
  if (document.hidden) return { started: false, reason: 'this tab is hidden and throttled; tabs_select it first' };
  const previous = window.__vpSweep;
  if (previous && !previous.finished) return { started: false, reason: 'a sweep is already running', done: previous.done, total: previous.total };

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const every = (list) => list.map((_, i) => i);
  const sizes = cfg.sizes ?? every(viewer.sizes);
  const pages = cfg.pages ?? every(viewer.pages);
  const scenarios = cfg.scenarios ?? (viewer.scenarios.length ? every(viewer.scenarios) : [null]);
  const frames = cfg.frames ?? [viewer.selection().frame ?? 'bars'];
  const measure = cfg.measure ?? (() => ({}));
  const cases = frames.flatMap((frame) => sizes.flatMap((size) => pages.flatMap((page) => scenarios.map((scenario) => ({ size, page, scenario, frame, view: 'single' })))));
  const run = {
    label: viewer.label,
    total: cases.length,
    done: 0,
    results: [],
    errors: [],
    finished: false,
    stop: false,
    startedAt: new Date().toISOString(),
  };
  window.__vpSweep = run;
  const restore = viewer.selection();

  const measureCase = async (target) => {
    const st = await viewer.select(target);
    if (!st.hook) throw new Error('hook lost');
    const c = viewer.ctx();
    await c.sleep(cfg.settle ?? 300);
    const data = await measure(c, st);
    c.alive();
    return {
      size: st.size,
      frame: st.frame,
      frameSize: st.frameSize,
      page: st.page,
      scenario: st.scenario,
      ...(st.note ? { note: st.note } : {}),
      ...(st.late ? { late: true } : {}),
      ...(document.hidden ? { hidden: true } : {}),
      layout: c.layout().join(','),
      hScroll: c.hScroll(),
      ...data,
      blocked: c.w.__writeBlock.report().blocked.map((entry) => `${entry.method} ${entry.path}`),
    };
  };

  (async () => {
    for (const target of cases) {
      if (run.stop) break;
      let record;
      for (let attempt = 0; ; attempt++) {
        try {
          record = await measureCase(target);
          break;
        } catch (error) {
          if (String(error?.message ?? error).includes('hook lost') && attempt < 2) {
            await sleep(2000);
            continue;
          }
          const st = viewer.state();
          record = { size: st.size, frame: st.frame, frameSize: st.frameSize, page: st.page, scenario: st.scenario, error: String(error?.message ?? error) };
          run.errors.push(`${record.size} ${record.frame} ${record.page} ${record.scenario ?? ''}: ${record.error}`);
          break;
        }
      }
      run.results.push(record);
      run.done++;
    }
    run.finishedAt = new Date().toISOString();
    try {
      localStorage.setItem('__vpSweepResult', JSON.stringify(run));
    } catch {}
    if (cfg.restore !== false) await viewer.select(restore);
    run.finished = true;
  })();

  return { started: true, total: cases.length };
})
