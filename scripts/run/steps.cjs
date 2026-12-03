const { quiet, gate } = require('./pages.cjs');
const { sleep } = require('./util.cjs');

const clickAll = async (run, p, [, a, b]) => {
  const { cfg, waits, stepTimeout } = run;
  const n = await p.evaluate(
    async ([selector, count, timeout]) => {
      const h = window.__vpRun;
      await h.waitFor(selector, null, timeout);
      const els = [...document.querySelectorAll(selector)].filter(h.visible).slice(0, count ?? Infinity);
      for (const el of els) {
        el.click();
        await new Promise((r) => setTimeout(r, 150));
      }
      return els.length;
    },
    [a, b, stepTimeout],
  );
  if (b && n < b) throw new Error(`clickAll ${a}: ${n} of ${b}`);
  await sleep(cfg.afterClickMs ?? waits.afterClickMs);
  await quiet(run, p, { timeout: 5000 });
};
const setState = async (p, [, a, b]) => {
  const end = Date.now() + 8000;
  while (!(await p.evaluate(([k, v]) => window.__vpRun.setState(k, v), [a, b]))) {
    if (Date.now() > end) throw new Error(`state ${a} not found`);
    await sleep(200);
  }
};
const clickStep = async (run, p, [kind, a, b], reused) => {
  const { cfg, waits, stepTimeout } = run;
  const clicked = await p.evaluate(
    async ([kind, a, b, textTimeout, timeout]) => {
      const h = window.__vpRun;
      if (kind === 'tab') {
        const el = await h.waitFor('[role="tab"]', a, timeout);
        if (!el) return `tab ${a} not found`;
        if (el.getAttribute('aria-selected') !== 'true') el.click();
        return null;
      }
      const el = await h.waitFor(a, kind === 'text' ? b : null, kind === 'text' ? textTimeout : timeout);
      if (!el) return kind === 'text' ? null : `not found: ${a}`;
      el.click();
      return null;
    },
    [kind, a, b, reused ? 300 : 5000, stepTimeout],
  );
  if (clicked) throw new Error(clicked);
  await sleep(cfg.afterClickMs ?? waits.afterClickMs);
  await quiet(run, p, { timeout: 5000 });
};
const runStep = async (run, p, step, { reused = false, row }) => {
  const [kind, a, b] = step;
  if (kind === 'wait') return sleep(a);
  if (kind === 'idle') {
    if (!(await gate(run, p, a ?? 3000, { imgs: false }))) row.gateTimeout = true;
    return;
  }
  if (kind === 'overlayReady') {
    if (!(await gate(run, p, a ?? 3000))) row.gateTimeout = true;
    return;
  }
  if (kind === 'gone') {
    await p.waitForFunction((s) => !window.__vpRun.find(s), a, { polling: 50, timeout: b ?? 3000 }).catch(() => {});
    return;
  }
  if (kind === 'clickAll') return clickAll(run, p, step);
  if (kind === 'state') return setState(p, step);
  return clickStep(run, p, step, reused);
};

const openCount = (run, p) =>
  p.evaluate((sel) => [...document.querySelectorAll(sel)].filter((e) => e.getBoundingClientRect().height > 0).length, run.openSelector);
const closeAll = async (run, p, base) => {
  let n = await openCount(run, p);
  const end = Date.now() + 2000;
  while (n > base && Date.now() < end) {
    await p.keyboard.press('Escape');
    const stepEnd = Date.now() + 500;
    let m = n;
    while (m === n && Date.now() < stepEnd) {
      await sleep(50);
      m = await openCount(run, p);
    }
    n = m;
  }
  if (n !== base) return false;
  await p.evaluate(() => {
    document.activeElement?.blur?.();
    window.scrollTo(0, 0);
  });
  await quiet(run, p, { timeout: 3000 });
  return true;
};

module.exports = { runStep, openCount, closeAll };
