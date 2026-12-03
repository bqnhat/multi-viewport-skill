  const hookOn = (cell) => {
    try {
      return !!cell?.docState && cell.frame.contentWindow?.document === cell.docState.doc && !!cell.frame.contentWindow.__writeBlock;
    } catch {
      return false;
    }
  };
  const primary = () => cells.find((cell) => cell.size === sel.size) ?? cells[0] ?? null;
  const cellOf = (size) => {
    if (size == null) return primary();
    if (typeof size === 'object') return size;
    const index = resolve('size', size);
    return cells.find((cell) => cell.size === index) ?? null;
  };

  const pageActions = (w, waitFor, alive) => {
    const quiet = async ({ idle = 500, timeout = 15000 } = {}) => {
      const end = Date.now() + timeout;
      let last = -1;
      let since = Date.now();
      while (Date.now() < end) {
        const count = w.performance.getEntriesByType('resource').length;
        if (w.__vpInflight > 0 || count !== last) {
          last = count;
          since = Date.now();
        } else if (Date.now() - since >= idle) {
          return true;
        }
        await sleep(100);
      }
      return false;
    };
    const click = async (target, o = {}) => {
      const el = typeof target === 'string' ? await waitFor(target, { timeout: 5000, ...o }) : target;
      if (!el) return null;
      alive();
      el.click();
      await sleep(o.after ?? 300);
      await quiet();
      return el;
    };
    const tab = async (name, { timeout = 10000 } = {}) => {
      const el = await waitFor('[role="tab"]', { text: name, timeout });
      if (el && el.getAttribute('aria-selected') !== 'true') await click(el);
      return el;
    };
    return { quiet, click, tab };
  };
  const rectOf = (el) => {
    const r = el.getBoundingClientRect();
    return { l: R(r.left), t: R(r.top), r: R(r.right), b: R(r.bottom), w: R(r.width), h: R(r.height) };
  };
  const clipIn = (d, w, el) => {
    const view = { l: 0, t: 0, r: d.documentElement.clientWidth, b: d.documentElement.clientHeight };
    let mode = w.getComputedStyle(el).position;
    for (let p = el.parentElement; p && p !== d.body && p !== d.documentElement; p = p.parentElement) {
      const cs = w.getComputedStyle(p);
      const transformed =
        cs.transform !== 'none' || cs.filter !== 'none' || cs.perspective !== 'none' || /paint|layout|strict|content/.test(cs.contain);
      const containing = mode === 'fixed' ? transformed : mode === 'absolute' ? cs.position !== 'static' || transformed : true;
      if (!containing) continue;
      const pr = p.getBoundingClientRect();
      if (cs.overflowX !== 'visible') {
        view.l = Math.max(view.l, pr.left + p.clientLeft);
        view.r = Math.min(view.r, pr.left + p.clientLeft + p.clientWidth);
      }
      if (cs.overflowY !== 'visible') {
        view.t = Math.max(view.t, pr.top + p.clientTop);
        view.b = Math.min(view.b, pr.top + p.clientTop + p.clientHeight);
      }
      mode = cs.position;
    }
    return { l: R(view.l), t: R(view.t), r: R(view.r), b: R(view.b) };
  };
  const cutIn = (d, w, el) => {
    const r = el.getBoundingClientRect();
    const c = clipIn(d, w, el);
    return {
      l: Math.max(0, R(c.l - r.left)),
      r: Math.max(0, R(r.right - c.r)),
      t: Math.max(0, R(c.t - r.top)),
      b: Math.max(0, R(r.bottom - c.b)),
    };
  };
  const textRectIn = (d, el) => {
    const walker = d.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let box = null;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.textContent.trim()) continue;
      const range = d.createRange();
      range.selectNodeContents(n);
      const r = range.getBoundingClientRect();
      box = box
        ? { l: Math.min(box.l, r.left), t: Math.min(box.t, r.top), r: Math.max(box.r, r.right), b: Math.max(box.b, r.bottom) }
        : { l: r.left, t: r.top, r: r.right, b: r.bottom };
    }
    return box && { l: R(box.l), t: R(box.t), r: R(box.r), b: R(box.b) };
  };
  const layoutIn = (d) => {
    if (!cfg.layoutPattern) return [];
    const pattern = new RegExp(cfg.layoutPattern);
    const names = new Set();
    for (const el of [...d.querySelectorAll('body *')].slice(0, 4000)) {
      const name = el.__vueParentComponent?.type?.__name ?? el.__vue__?.$options?.name;
      if (name && pattern.test(name)) names.add(name);
    }
    return [...names].sort();
  };
  const vhRiskIn = (d, visible, lvh, limit) =>
    vhScan(d, visible, lvh, limit, (el, prop, value, grows, frameH) => {
      const r = rectOf(el);
      return {
        tag: el.tagName.toLowerCase(),
        cls: String(el.className).slice(0, 80),
        prop,
        value,
        rect: r,
        grows,
        overflowOnPhone: Math.max(0, r.b + grows - frameH),
      };
    });
  const ctx = (size) => {
    const cell = cellOf(size);
    const docState = cell?.docState;
    if (!docState) throw new Error('hook lost');
    const d = docState.doc;
    const w = d.defaultView;
    if (!w) throw new Error('hook lost');
    const { device, W, H, screenH, lvh, landscape } = dimsOf(cell.size);
    const frameMode = frames[sel.frame];
    const alive = () => {
      if (!hookOn(cell) || cell.frame.contentWindow.document !== d) throw new Error('hook lost');
    };
    const { visible, find, waitUntil } = pageTools(d, w, sleep);
    const waitFor = async (selector, o = {}) => waitUntil(selector, o, Date.now() + (o.timeout ?? 10000));
    const { quiet, click, tab } = pageActions(w, waitFor, alive);
    const rect = rectOf;
    const clipOf = (el) => clipIn(d, w, el);
    const cut = (el) => cutIn(d, w, el);
    const textRect = (el) => textRectIn(d, el);
    const layout = () => layoutIn(d);
    const hScroll = () => d.documentElement.scrollWidth - d.documentElement.clientWidth;
    const vhRisk = ({ limit = 30 } = {}) => vhRiskIn(d, visible, lvh, limit);
    return {
      d,
      w,
      device,
      W,
      H,
      screenH,
      lvh,
      landscape,
      frame: frameMode,
      sleep,
      alive,
      visible,
      find,
      waitFor,
      quiet,
      click,
      tab,
      rect,
      clipOf,
      cut,
      textRect,
      layout,
      hScroll,
      vhRisk,
    };
  };

