  const el = (tag, css, text) => {
    const node = document.createElement(tag);
    if (css) node.style.cssText = css;
    if (text != null) node.textContent = text;
    return node;
  };
  const root = el(
    'div',
    'position:fixed;inset:0;z-index:2147483646;background:#dfe3ea;display:flex;flex-direction:column;font:12px/1.3 system-ui,sans-serif;color:#1b1f24',
  );
  const bar = el('div', 'display:flex;flex-wrap:wrap;gap:4px;padding:6px;background:#1b1f24;align-items:center');
  const stage = el('div', 'flex:1;min-height:0;overflow:hidden;padding:8px;display:flex;flex-direction:column;align-items:center;gap:4px');
  const head = el('div', 'font-weight:600;flex:none;text-align:center');
  const board = el(
    'div',
    'flex:1;min-height:0;align-self:stretch;overflow:auto;display:flex;flex-wrap:wrap;justify-content:center;align-content:flex-start;gap:8px',
  );
  stage.append(head, board);
  root.append(bar, stage);
  document.body.appendChild(root);
  document.title = `🔒 ${label} viewer`;

  const button = (text, title, onClick) => {
    const node = el('button', 'border:0;border-radius:4px;padding:3px 6px;cursor:pointer;font:inherit', text);
    node.type = 'button';
    node.title = title;
    node.onclick = onClick;
    return node;
  };
  const separator = () => el('span', 'width:1px;height:16px;background:#666;margin:0 4px');
  const status = el('span', 'color:#fff;padding:3px 6px;border-radius:4px;margin-left:auto;font-weight:600');
  const toggled = (i) => {
    const next = sel.sizes.includes(i) ? sel.sizes.filter((size) => size !== i) : [...sel.sizes, i];
    return next.length ? next : sel.sizes;
  };
  const sizeButtons = sizes.map(([device, W, H], i) =>
    button(`${W}×${H}`, device, () => api.select(isGrid() ? { sizes: toggled(i) } : { size: i })),
  );
  const gridButton = button('▦ Grid', 'Show every selected size at once; the frames share one set of API answers and one WebSocket', () =>
    api.select({ view: isGrid() ? 'single' : 'grid' }),
  );
  const zoomButton = button('Zoom', 'Grid zoom: fit, 50%, 75%, 100%', () => api.select({ zoom: zooms[(sel.zoom + 1) % zooms.length] }));
  const syncButtons = [
    button('⇅ Scroll', 'Scroll every frame with the one you scroll: the same element at the top, else the same share of the page', () =>
      api.select({ sync: { scroll: !sel.sync.scroll } }),
    ),
    button('↪ URL', 'When the frame you use moves to another URL, move every frame there', () =>
      api.select({ sync: { url: !sel.sync.url } }),
    ),
    button(
      '☝ Actions',
      'Replay your clicks, typed values, Enter and Esc in every frame (writes stay blocked; off when a frame loses its write block)',
      () => api.select({ sync: { act: !sel.sync.act } }),
    ),
  ];
  const syncSeparator = separator();
  const pageButtons = pages.map((page, i) => button(page.name, page.path, () => api.select({ page: i })));
  const scenarioButtons = scenarios.map((scenario, i) => button(scenario.name, scenario.name, () => api.select({ scenario: i })));
  const frameButtons = [
    button('Browser bars', 'Frame = visible web area with the browser bars shown (estimated per device)', () =>
      api.select({ frame: 'bars' }),
    ),
    button('Full screen', 'Frame = whole device screen, no browser bars', () => api.select({ frame: 'screen' })),
  ];
  const rerunButton = button('↻ Rerun', 'Run the scenario again on the current page without reloading', () => api.rerun());
  const reloadButton = button(
    '⟳ Reload page',
    'Reload the frames with fresh API answers (needed after a code change: HMR is off inside them)',
    () => api.reload(),
  );
  bar.append(
    el('span', 'color:#fff;font-weight:700;margin-right:6px', label),
    ...sizeButtons,
    gridButton,
    zoomButton,
    syncSeparator,
    ...syncButtons,
    separator(),
    ...frameButtons,
    separator(),
    ...pageButtons,
  );
  if (scenarios.length) bar.append(separator(), ...scenarioButtons, separator(), rerunButton);
  bar.append(reloadButton, status);

  const highlight = (buttons, picked) =>
    buttons.forEach((node, i) => {
      const on = picked(i);
      node.style.background = on ? '#4c8bf5' : '#e8eaed';
      node.style.color = on ? '#fff' : '#1b1f24';
    });
  const statusOf = (cell) =>
    hookOn(cell) ? (cell.docState.late ? 'late' : 'on') : !cell.started ? 'idle' : cell.docState ? 'lost' : 'loading';
  const fit = (list, tagHeight) => {
    const fits = (scale) => {
      let x = 0;
      let rowHeight = 0;
      let total = 0;
      for (const { W, H } of list) {
        const width = W * scale;
        if (width > board.clientWidth) return false;
        if (x && x + width > board.clientWidth) {
          total += rowHeight + 8;
          x = 0;
          rowHeight = 0;
        }
        x += width + 8;
        rowHeight = Math.max(rowHeight, H * scale + tagHeight);
      }
      return total + rowHeight <= board.clientHeight;
    };
    if (fits(1)) return 1;
    let low = 0.1;
    let high = 1;
    for (let i = 0; i < 12; i++) {
      const mid = (low + high) / 2;
      if (fits(mid)) low = mid;
      else high = mid;
    }
    return low;
  };
  const shareText = () => {
    const shared = shareState();
    if (!shared) return '';
    const unshared = Object.values(shared.passed).reduce((sum, count) => sum + count, 0);
    return [
      `API calls: ${shared.calls} distinct, ${shared.sent} sent, ${shared.reused} reused`,
      shared.sockets.attached ? `sockets: ${shared.sockets.real} real for ${shared.sockets.attached} frames` : '',
      unshared ? `not shared: ${unshared}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
  };
  const paintStatus = () => {
    const all = cells.map(statusOf);
    const worst = ['lost', 'late', 'loading', 'idle', 'on'].find((kind) => all.includes(kind)) ?? 'lost';
    const loading = ['… LOADING', '#5f6368'];
    const [text, color] = {
      lost: ['⚠ HOOK LOST — DO NOT TOUCH', '#b00020'],
      late: ['⚠ HOOK LATE — CHECK THE LOG', '#b26a00'],
      loading,
      idle: loading,
      on: [busy ? '🔒 WRITE-BLOCK ON · running…' : '🔒 WRITE-BLOCK ON', '#1b7f3b'],
    }[worst];
    status.textContent = text;
    status.style.background = color;
  };
  const paintBar = (grid) => {
    highlight(sizeButtons, (i) => (grid ? sel.sizes.includes(i) : i === sel.size));
    highlight(pageButtons, (i) => i === sel.page);
    highlight(scenarioButtons, (i) => i === sel.scenario);
    highlight(frameButtons, (i) => i === sel.frame);
    highlight([gridButton], () => grid);
    zoomButton.textContent = `Zoom: ${zooms[sel.zoom] === 'fit' ? 'fit' : `${zooms[sel.zoom]}%`}`;
    zoomButton.style.display = grid ? '' : 'none';
    highlight(syncButtons, (i) => sel.sync[syncKinds[i]]);
    for (const node of [syncSeparator, ...syncButtons]) node.style.display = grid ? '' : 'none';
    for (const node of [zoomButton, rerunButton, reloadButton]) node.style.background = '#e8eaed';
  };
  const paintCell = ({ cell, device, W, H, landscape }, { grid, alone, scale }) => {
    const lost = statusOf(cell) === 'lost';
    const own = sel.frameZoom.get(cell.size);
    const s = own ? own / 100 : scale;
    cell.scale = s;
    cell.shown = !alone || cell === alone;
    Object.assign(
      cell.box.style,
      cell.shown ? { position: '', visibility: '', left: '' } : { position: 'absolute', visibility: 'hidden', left: '-100000px' },
    );
    cell.zoomText.textContent = `${R(s * 100)}%`;
    cell.zoomText.style.background = own ? '#4c8bf5' : '#e8eaed';
    cell.zoomText.style.color = own ? '#fff' : '#1b1f24';
    cell.alone.style.display = grid ? '' : 'none';
    cell.alone.textContent = cell === alone ? '✕' : '⤢';
    cell.alone.style.background = cell === alone ? '#4c8bf5' : '#e8eaed';
    cell.alone.style.color = cell === alone ? '#fff' : '#1b1f24';
    cell.shield.style.display = hookOn(cell) ? 'none' : 'block';
    cell.wrap.style.width = `${Math.floor(W * s)}px`;
    cell.wrap.style.height = `${Math.floor(H * s)}px`;
    cell.frame.style.transform = `scale(${s})`;
    cell.frame.style.width = `${W}px`;
    cell.frame.style.height = `${H}px`;
    cell.tag.style.width = `${Math.floor(W * s)}px`;
    cell.turn.textContent = W * s >= 240 ? '⟳ Landscape' : '⟳';
    cell.turn.style.background = landscape ? '#4c8bf5' : '#e8eaed';
    cell.turn.style.color = landscape ? '#fff' : '#1b1f24';
    cell.text.style.color = lost ? '#b00020' : '';
    cell.text.textContent = grid
      ? `${W}×${H} ${device}${lost ? ' — HOOK LOST' : ''}${cell.note ? ` — ${cell.note}` : ''}${cell.syncNote ? ` — ${cell.syncNote}` : ''}`
      : '';
    cell.text.title = cell.text.textContent;
  };
  const headText = (list, { grid, alone, scale }) => {
    const main = list.find(({ cell }) => cell === primary());
    const frameText = frames[sel.frame] === 'bars' ? 'browser bars shown (estimated)' : 'full screen';
    return (
      grid
        ? [
            label,
            pages[sel.page]?.name,
            alone
              ? `1 of ${cells.length} sizes shown alone (✕ or Esc returns), ${frameText}`
              : `${cells.length} sizes, ${frameText}, at ${R(scale * 100)}%`,
            shareText(),
            sync.reason,
          ]
        : [
            label,
            pages[sel.page]?.name,
            `${main.device}${main.landscape ? ' landscape' : ''} ${main.W}×${main.H}${main.H !== main.screenH ? ` (screen ${main.W}×${main.screenH} minus browser bars, estimated)` : ' (full screen)'}${main.cell.scale !== 1 ? ` (shown at ${R(main.cell.scale * 100)}%)` : ''}`,
            main.cell.note,
          ]
    )
      .filter(Boolean)
      .join(' — ');
  };
  const paint = () => {
    const grid = isGrid();
    paintStatus();
    paintBar(grid);
    if (!cells.length) return;
    const alone = focused();
    const list = cells.map((cell) => ({ cell, ...dimsOf(cell.size) }));
    const shown = list.filter(({ cell }) => !alone || cell === alone);
    const fitted = shown.filter(({ cell }) => !sel.frameZoom.has(cell.size));
    const scale = grid && zooms[sel.zoom] !== 'fit' && !alone ? Number(zooms[sel.zoom]) / 100 : fitted.length ? fit(fitted, 18) : 1;
    const view = { grid, alone, scale };
    for (const item of list) paintCell(item, view);
    head.textContent = headText(list, view);
  };

