  const keyOf = {
    size: ([, W, H]) => `${W}x${H}`,
    page: (page) => page.name,
    scenario: (scenario) => scenario.name,
    frame: (frameMode) => frameMode,
    view: (view) => view,
    zoom: (zoom) => zoom,
  };
  const listOf = { size: sizes, page: pages, scenario: scenarios, frame: frames, view: views, zoom: zooms };
  const kinds = ['size', 'page', 'scenario', 'frame', 'view', 'zoom'];
  const resolve = (kind, value) => {
    const list = listOf[kind];
    if (value == null) return -1;
    if (kind !== 'zoom' && Number.isInteger(value)) return value >= 0 && value < list.length ? value : -1;
    const wanted = kind === 'size' ? String(value).replace('×', 'x') : kind === 'zoom' ? String(value).replace('%', '') : String(value);
    return list.findIndex((item) => keyOf[kind](item) === wanted || (kind === 'size' && item[0] === wanted));
  };
  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem('__vpSel') || '{}');
    } catch {
      return {};
    }
  })();
  const sel = {};
  const byPriority = (key) => (cfg.resume ? [saved[key], cfg.initial?.[key]] : [cfg.initial?.[key], saved[key]]);
  for (const kind of kinds) {
    const picked = byPriority(kind)
      .map((value) => resolve(kind, value))
      .find((i) => i >= 0);
    sel[kind] = picked ?? (kind === 'size' ? Math.max(0, resolve('size', '390x844')) : 0);
  }
  const pickSizes = (value) =>
    Array.isArray(value) ? [...new Set(value.map((item) => resolve('size', item)).filter((i) => i >= 0))].sort((a, b) => a - b) : [];
  sel.sizes =
    byPriority('sizes')
      .map(pickSizes)
      .find((list) => list.length) ?? [pickSizes(gridDefault), sizes.map((_, i) => i)].find((list) => list.length);
  sel.rotated =
    byPriority('rotated')
      .map((value) => (Array.isArray(value) ? pickSizes(value) : null))
      .find(Boolean) ?? [];
  const pickZooms = (value) =>
    new Map(
      Object.entries(value && typeof value === 'object' ? value : {})
        .map(([size, percent]) => [resolve('size', size), Number(percent)])
        .filter(([i, percent]) => i >= 0 && percent >= 10 && percent <= 200),
    );
  sel.frameZoom = pickZooms(byPriority('frameZoom').find((value) => value && typeof value === 'object'));
  sel.focus =
    byPriority('focus')
      .map((value) => resolve('size', value))
      .find((i) => i >= 0) ?? null;
  const syncKinds = ['scroll', 'url', 'act'];
  const pickSync = (value, base = {}) =>
    Object.fromEntries(syncKinds.map((kind) => [kind, value && kind in value ? !!value[kind] : !!base[kind]]));
  sel.sync = pickSync(byPriority('sync').find((value) => value && typeof value === 'object'));
  const dimsOf = (size) => dims(size, frames[sel.frame], sel.rotated.includes(size));
  const isGrid = () => views[sel.view] === 'grid';
  const focused = () => (isGrid() && sel.focus != null ? (cells.find((cell) => cell.size === sel.focus) ?? null) : null);
  if (isGrid() && !sel.sizes.includes(sel.size)) sel.size = sel.sizes[0];
  const selection = () => ({
    size: keyOf.size(sizes[sel.size]),
    page: pages[sel.page]?.name,
    scenario: scenarios[sel.scenario]?.name,
    frame: frames[sel.frame],
    view: views[sel.view],
    zoom: zooms[sel.zoom],
    sizes: sel.sizes.map((i) => keyOf.size(sizes[i])),
    rotated: sel.rotated.map((i) => keyOf.size(sizes[i])),
    frameZoom: Object.fromEntries([...sel.frameZoom].map(([i, percent]) => [keyOf.size(sizes[i]), percent])),
    focus: sel.focus == null ? null : keyOf.size(sizes[sel.focus]),
    sync: { ...sel.sync },
  });
  const persist = () => {
    try {
      localStorage.setItem('__vpSel', JSON.stringify(selection()));
    } catch {}
  };

  const frameSizeOf = (size) => (({ W, H }) => `${W}x${H}`)(dimsOf(size));
  const cellState = (cell) => ({
    size: keyOf.size(sizes[cell.size]),
    device: sizes[cell.size][0],
    frameSize: frameSizeOf(cell.size),
    landscape: sel.rotated.includes(cell.size),
    zoom: sel.frameZoom.get(cell.size) ?? null,
    scale: cell.scale ?? null,
    shown: cell.shown ?? true,
    hook: hookOn(cell),
    late: !!cell.docState?.late,
    loaded: cell.loaded,
    note: cell.note,
    sync: cell.syncNote,
  });
  const shareState = () => {
    if (!share) return null;
    const repeated = [...share.perKey]
      .filter(([, count]) => count > 1)
      .map(([key, count]) => {
        const [verb, href] = key.split(' ');
        return `${verb} ${new URL(href).pathname} ×${count}`;
      });
    return {
      calls: share.perKey.size,
      sent: share.sent,
      reused: share.served,
      repeated,
      passed: Object.fromEntries(share.passed),
      sockets: { real: share.wsReal, attached: share.wsAttached },
    };
  };
  const state = () => {
    const main = primary();
    const started = cells.filter((cell) => cell.started);
    return {
      label,
      view: views[sel.view],
      size: keyOf.size(sizes[sel.size]),
      device: sizes[sel.size][0],
      frame: frames[sel.frame],
      frameSize: frameSizeOf(sel.size),
      landscape: sel.rotated.includes(sel.size),
      page: pages[sel.page]?.name,
      scenario: scenarios[sel.scenario]?.name ?? null,
      hook: started.length > 0 && started.every(hookOn),
      late: cells.some((cell) => cell.docState?.late),
      hmrStubbed: main?.docState?.doc.defaultView?.__vpHmrStubbed ?? 0,
      busy,
      note: main?.note ?? '',
      installs,
      lateInstalls,
      ...(isGrid()
        ? {
            focus: focused() ? keyOf.size(sizes[sel.focus]) : null,
            sync: { ...sel.sync, reason: sync.reason },
            cells: cells.map(cellState),
            share: shareState(),
          }
        : {}),
    };
  };

