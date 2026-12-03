  const runScenario = async (my, cell) => {
    const scenario = scenarios[sel.scenario];
    if (!scenario) return;
    try {
      const result = await scenario.run(ctx(cell));
      if (my === token && typeof result === 'string') cell.note = result;
    } catch (error) {
      if (my === token) cell.note = `scenario error: ${error?.message ?? error}`;
    }
  };

  const prepare = async (my, cell) => {
    const c = ctx(cell);
    const page = pages[sel.page];
    const ready = cell.resumeAt ? cfg.ready : (page.ready ?? cfg.ready);
    await c.waitFor(ready ?? '#app > *, #root > *', { timeout: 30000, hidden: true });
    await c.quiet();
    if (my !== token) return;
    if (cfg.loginPath && c.w.location.pathname === cfg.loginPath && page.path !== cfg.loginPath) {
      cell.note = 'not logged in — log in, then press Reload page';
      return;
    }
    if (cell.resumeAt) return;
    if (page.tab && !(await c.tab(page.tab))) cell.note = `tab ${page.tab} not found`;
    if (my !== token) return;
    await runScenario(my, cell);
  };

  const makeCell = (size) => {
    const { W, H } = dimsOf(size);
    const cell = { size, docState: null, note: '', syncNote: '', started: false, loaded: false, pending: new Set(), leaving: [] };
    cell.tag = el('div', 'height:18px;display:flex;align-items:center;gap:4px;font-size:11px;white-space:nowrap;overflow:hidden');
    cell.turn = button('', 'Turn this frame between portrait and landscape; the page stays loaded', () => api.rotate(size));
    const small = (node) => {
      node.style.cssText += ';padding:0 4px;font-size:11px;line-height:16px;flex:none';
      return node;
    };
    small(cell.turn);
    cell.zoomOut = small(button('−', 'Make this frame smaller', () => api.zoomFrame(size, '-')));
    cell.zoomText = small(
      button('', 'This frame’s zoom; blue = set by hand, click to follow the grid zoom again', () => api.zoomFrame(size, null)),
    );
    cell.zoomIn = small(button('+', 'Make this frame larger', () => api.zoomFrame(size, '+')));
    cell.alone = small(
      button('⤢', 'Show only this frame, as large as fits (✕ or Esc returns to the grid); the page stays loaded', () => api.focus(size)),
    );
    cell.text = el('span', 'overflow:hidden;text-overflow:ellipsis');
    cell.tag.append(cell.turn, cell.zoomOut, cell.zoomText, cell.zoomIn, cell.alone, cell.text);
    cell.wrap = el('div', 'position:relative;overflow:hidden;outline:1px solid #8a93a0;background:#fff');
    cell.frame = el('iframe', `width:${W}px;height:${H}px;border:0;display:block;transform-origin:0 0`);
    cell.shield = el('div', 'position:absolute;inset:0;background:rgba(176,0,32,.18);cursor:not-allowed;display:none');
    cell.wrap.append(cell.frame, cell.shield);
    cell.box = el('div', 'flex:none');
    cell.box.append(cell.tag, cell.wrap);
    return cell;
  };

  const loadCell = async (my, cell) => {
    if (my !== token) return;
    cell.started = true;
    paint();
    cell.frame.src = cell.resumeAt ?? pages[sel.page].path;
    const deadline = Date.now() + 30000;
    while (my === token && !cell.docState && Date.now() < deadline) {
      install(cell);
      await sleep(10);
    }
    if (my !== token) return;
    if (!cell.docState) {
      cell.note = 'could not install the hook';
    } else {
      try {
        await prepare(my, cell);
      } catch (error) {
        if (my === token) cell.note = `error: ${error?.message ?? error}`;
      }
    }
    cell.loaded = true;
    paint();
  };

  const loadEach = (my, queue) =>
    Promise.all(
      Array.from({ length: Math.min(cfg.gridParallel ?? 4, queue.length) }, async () => {
        while (queue.length && my === token) await loadCell(my, queue.shift());
      }),
    );

  const render = async ({ fresh = false, at = new Map() } = {}) => {
    const my = ++token;
    sync.gen++;
    busy = true;
    persist();
    for (const cell of cells) release(cell);
    if (!isGrid()) endShare();
    else if (fresh || !share || share.page !== sel.page) {
      endShare();
      share = newShare(sel.page);
    }
    cells = (isGrid() ? sel.sizes : [sel.size]).map(makeCell);
    for (const cell of cells) cell.resumeAt = at.get(cell.size);
    board.replaceChildren(...cells.map((cell) => cell.box));
    paint();
    const first = primary();
    const queue = cells.filter((cell) => cell !== first);
    const firstLoad = loadCell(my, first);
    const until = Date.now() + 30000;
    while (queue.length && my === token && !first.docState && Date.now() < until) await sleep(10);
    await Promise.all([firstLoad, loadEach(my, queue)]);
    if (my === token) busy = false;
    paint();
    return state();
  };

  const canNavigate = () =>
    cells.length > 0 && cells.every((cell) => cell.loaded && hookOn(cell) && routerOf(cell.frame.contentWindow.document));

  const canReshape = () => cells.some((cell) => cell.loaded && sel.sizes.includes(cell.size)) && cells.every((cell) => !cell.loaded || hookOn(cell));

  const reshape = async () => {
    const my = ++token;
    busy = true;
    persist();
    const kept = new Map(cells.filter((cell) => sel.sizes.includes(cell.size)).map((cell) => [cell.size, cell]));
    const lead = [...kept.values()].find((cell) => cell.loaded);
    const href = hrefOf(lead.frame.contentWindow);
    const resumeAt = href !== pages[sel.page].path ? href : undefined;
    for (const cell of cells) {
      if (kept.has(cell.size)) continue;
      release(cell);
      cell.box.remove();
    }
    const added = [];
    cells = sel.sizes.map((size) => {
      const old = kept.get(size);
      if (old?.loaded) return old;
      const cell = old ?? makeCell(size);
      cell.resumeAt = resumeAt;
      added.push(cell);
      return cell;
    });
    for (let i = cells.length - 1; i >= 0; i--) {
      if (!cells[i].box.isConnected) board.insertBefore(cells[i].box, cells[i + 1]?.box ?? null);
    }
    paint();
    await loadEach(my, added);
    if (my === token) busy = false;
    paint();
    return state();
  };

  const navigate = async () => {
    const my = ++token;
    sync.gen++;
    busy = true;
    persist();
    releaseAll();
    if (share) Object.assign(share, { page: sel.page, store: new Map(), perKey: new Map(), passed: new Map(), sent: 0, served: 0 });
    const path = pages[sel.page].path;
    for (const cell of cells) {
      cell.resumeAt = undefined;
      cell.note = '';
      cell.syncNote = '';
      if (hrefOf(cell.frame.contentWindow) !== path) cell.syncUrl = path;
    }
    paint();
    await Promise.all(
      cells.map(async (cell) => {
        try {
          await routerOf(cell.frame.contentWindow.document).push(path);
          await prepare(my, cell);
        } catch (error) {
          if (my === token) cell.note = `error: ${error?.message ?? error}`;
        }
      }),
    );
    if (my === token) busy = false;
    paint();
    return state();
  };

