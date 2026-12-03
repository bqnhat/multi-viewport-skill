  const guardTimer = setInterval(() => cells.forEach(install), 4);
  const paintTimer = setInterval(paint, 500);
  window.addEventListener('resize', paint);
  const onKey = (event) => {
    if (event.key === 'Escape' && focused()) api.focus(null);
  };
  window.addEventListener('keydown', onKey);

  const api = {
    label,
    cfg,
    sizes,
    frames,
    views,
    pages,
    scenarios,
    state,
    ctx,
    selection,
    select: (next = {}) => {
      const before = { page: sel.page, view: sel.view };
      for (const kind of kinds) {
        const i = resolve(kind, next[kind]);
        if (i >= 0) sel[kind] = i;
      }
      if (next.sync && typeof next.sync === 'object') {
        sel.sync = pickSync(next.sync, sel.sync);
        if (next.sync.act) sync.reason = '';
        if (!sel.sync.act) {
          sync.gen++;
          releaseAll();
          unhoverAll();
        }
      }
      const picked = pickSizes(next.sizes);
      if (picked.length) sel.sizes = picked;
      if (Array.isArray(next.rotated)) sel.rotated = pickSizes(next.rotated);
      if ('frameZoom' in next) sel.frameZoom = pickZooms(next.frameZoom);
      if ('focus' in next) {
        const index = next.focus == null ? -1 : resolve('size', next.focus);
        sel.focus = index >= 0 ? index : null;
      }
      if (isGrid() && !sel.sizes.includes(sel.size)) {
        if (resolve('size', next.size) >= 0) sel.sizes = [...sel.sizes, sel.size].sort((a, b) => a - b);
        else sel.size = sel.sizes[0];
      }
      const keys = Object.keys(next);
      if (keys.length && keys.every((key) => ['zoom', 'rotated', 'frameZoom', 'focus', 'sync'].includes(key))) {
        persist();
        paint();
        return Promise.resolve(state());
      }
      if (keys.every((key) => key === 'page') && sel.page !== before.page && canNavigate()) return navigate();
      if (keys.every((key) => key === 'sizes') && isGrid() && canReshape()) return reshape();
      return render({ fresh: sel.page !== before.page || sel.view !== before.view });
    },
    rerun: async () => {
      const my = token;
      busy = true;
      paint();
      for (const cell of cells) if (cell.docState) await runScenario(my, cell);
      if (my === token) busy = false;
      paint();
      return state();
    },
    rotate: (size) => {
      const index = size == null ? sel.size : resolve('size', size);
      if (index >= 0) sel.rotated = sel.rotated.includes(index) ? sel.rotated.filter((i) => i !== index) : [...sel.rotated, index];
      persist();
      paint();
      return state();
    },
    zoomFrame: (size, value) => {
      const index = resolve('size', size);
      const cell = cells.find((item) => item.size === index);
      if (index < 0) return state();
      const now = R((cell?.scale ?? 1) * 100);
      const percent =
        value === '+'
          ? (zoomSteps.find((step) => step > now) ?? zoomSteps.at(-1))
          : value === '-'
            ? (zoomSteps.findLast((step) => step < now) ?? zoomSteps[0])
            : value == null
              ? null
              : Number(String(value).replace('%', ''));
      if (percent == null) sel.frameZoom.delete(index);
      else if (percent >= 10 && percent <= 200) sel.frameZoom.set(index, percent);
      persist();
      paint();
      return state();
    },
    focus: (size) => {
      const index = size == null ? -1 : resolve('size', size);
      sel.focus = index < 0 || index === sel.focus ? null : index;
      persist();
      paint();
      return state();
    },
    scrollAll: (to, size) => {
      const leader = cellOf(size);
      if (!hookOn(leader)) return state();
      const page = leader.frame.contentWindow.document.scrollingElement;
      const room = page.scrollHeight - page.clientHeight;
      const top = typeof to === 'object' && to ? Number(to.y) : Number(to) * room;
      if (!Number.isFinite(top)) return state();
      page.scrollTo({ top: Math.max(0, Math.min(R(top), room)), behavior: 'instant' });
      scrollFollow(leader);
      return state();
    },
    reload: () => render({ fresh: true }),
    report: (size) => {
      const cell = cellOf(size);
      return hookOn(cell) ? cell.frame.contentWindow.__writeBlock.report() : null;
    },
    destroy: () => {
      clearInterval(guardTimer);
      clearInterval(paintTimer);
      stopViteWatchers();
      window.removeEventListener('resize', paint);
      window.removeEventListener('keydown', onKey);
      token++;
      for (const cell of cells) release(cell);
      endShare();
      cells = [];
      root.remove();
    },
  };
  window.__vpViewer = api;

  const first = await Promise.race([render({ fresh: true }), sleep(cfg.returnAfter ?? 30000).then(() => null)]);
  return {
    installed: true,
    ...(first ?? state()),
    pages: pages.map((page) => page.name),
    scenarios: scenarios.map((scenario) => scenario.name),
  };
})
