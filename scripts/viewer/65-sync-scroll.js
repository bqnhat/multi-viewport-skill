  const pinned = (w, el, stop = w.document.body) => {
    for (let node = el; node && node !== stop; node = node.parentElement)
      if (/fixed|sticky/.test(w.getComputedStyle(node).position)) return true;
    return false;
  };
  const boxed = (w, el) => {
    for (let node = el; node && node !== w.document.body; node = node.parentElement)
      if (node.scrollHeight > node.clientHeight && /(auto|scroll)/.test(w.getComputedStyle(node).overflowY)) return true;
    return false;
  };
  const anchorOf = (w) => {
    const d = w.document;
    for (let y = 4; y < w.innerHeight * 0.6; y += 16) {
      for (const x of [w.innerWidth / 2, w.innerWidth / 4, (w.innerWidth * 3) / 4]) {
        const hit = d.elementFromPoint(x, y);
        if (!hit || pinned(w, hit) || boxed(w, hit)) continue;
        for (let el = hit; el && el !== d.body; el = el.parentElement) {
          const text = clean(el.getAttribute('aria-label') || el.getAttribute('alt') || el.textContent);
          if (text && text.length <= 80) return { el, key: identify(w, el, { shape: true }) };
        }
      }
    }
    return null;
  };
  const followers = (leader) => cells.filter((cell) => cell !== leader && cell.started && hookOn(cell));
  const scrollFollow = (leader) => {
    if (!hookOn(leader)) return;
    const lw = leader.frame.contentWindow;
    const top = lw.document.scrollingElement;
    const max = top.scrollHeight - top.clientHeight;
    const ratio = max > 0 ? top.scrollTop / max : 0;
    const anchor = top.scrollTop > 0 ? anchorOf(lw) : null;
    const anchorTop = anchor?.el.getBoundingClientRect().top;
    for (const cell of followers(leader)) {
      try {
        const w = cell.frame.contentWindow;
        const page = w.document.scrollingElement;
        const room = page.scrollHeight - page.clientHeight;
        const twin = anchor && locate(w, anchor.key);
        const wanted = twin ? page.scrollTop + twin.getBoundingClientRect().top - anchorTop : ratio * room;
        page.scrollTo({ top: Math.max(0, Math.min(R(wanted), room)), behavior: 'instant' });
      } catch {}
    }
  };
  const areaList = [].concat(
    cfg.syncScrollAreas ?? [
      '.v-navigation-drawer__content',
      '.v-table__wrapper',
      '.v-slide-group__container',
      '.v-overlay--active .v-card-text',
      '.v-overlay--active .v-list',
      '[data-sync-scroll]',
    ],
  );
  const overflows = (w, el) => {
    const style = w.getComputedStyle(el);
    return (
      (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight) ||
      (/(auto|scroll)/.test(style.overflowX) && el.scrollWidth > el.clientWidth)
    );
  };
  const areaSelector = (w, el) =>
    areaList.find((selector) => el.matches(selector)) ??
    el.tagName.toLowerCase() +
      [...el.classList]
        .filter((name) => !/\d|--/.test(name))
        .map((name) => `.${w.CSS.escape(name)}`)
        .join('');
  const areaPeers = (w, key) =>
    [...w.document.querySelectorAll(key.sel)].filter(
      (el) => !!el.closest(overlayScope) === key.overlay && shown(w, el) && overflows(w, el),
    );
  const areaKey = (w, el) => {
    const key = { sel: areaSelector(w, el), overlay: !!el.closest(overlayScope) };
    const at = areaPeers(w, key).indexOf(el);
    key.nth = at >= 0 ? at : null;
    return key;
  };
  const axes = [
    { pos: 'scrollLeft', size: 'scrollWidth', view: 'clientWidth', edge: 'left' },
    { pos: 'scrollTop', size: 'scrollHeight', view: 'clientHeight', edge: 'top' },
  ];
  const innerPeers = (w, key, area) => peersOf(w, key).filter((el) => el !== area && area.contains(el));
  const innerAnchor = (w, area, axis) => {
    const box = area.getBoundingClientRect();
    for (const offset of [8, 24, 48, 96, 160]) {
      const x = axis.edge === 'left' ? box.left + offset : box.left + box.width / 2;
      const y = axis.edge === 'top' ? box.top + offset : box.top + box.height / 2;
      const hit = w.document.elementFromPoint(x, y);
      if (!hit || !area.contains(hit) || pinned(w, hit, area)) continue;
      for (let el = hit; el && el !== area; el = el.parentElement) {
        const text = clean(el.getAttribute('aria-label') || el.getAttribute('alt') || el.textContent);
        if (!text || text.length > 80) continue;
        const key = identify(w, el, { shape: true });
        key.nth = innerPeers(w, key, area).indexOf(el);
        if (key.nth >= 0) return { key, at: el.getBoundingClientRect()[axis.edge] - box[axis.edge] };
      }
    }
    return null;
  };
  const areaFollow = (leader, area) => {
    if (!hookOn(leader) || !area.isConnected) return;
    const lw = leader.frame.contentWindow;
    const key = areaKey(lw, area);
    const plans = axes
      .filter((axis) => area[axis.size] > area[axis.view])
      .map((axis) => ({
        axis,
        share: area[axis.pos] / (area[axis.size] - area[axis.view]),
        anchor: area[axis.pos] > 0 ? innerAnchor(lw, area, axis) : null,
      }));
    for (const cell of followers(leader)) {
      try {
        const w = cell.frame.contentWindow;
        const peers = areaPeers(w, key);
        const twin = pick(peers, key.nth);
        if (!twin) continue;
        const to = {};
        for (const { axis, share, anchor } of plans) {
          const room = twin[axis.size] - twin[axis.view];
          const match = anchor && innerPeers(w, anchor.key, twin)[anchor.key.nth];
          const wanted = match
            ? twin[axis.pos] + match.getBoundingClientRect()[axis.edge] - twin.getBoundingClientRect()[axis.edge] - anchor.at
            : share * room;
          to[axis.edge] = Math.max(0, Math.min(R(wanted), room));
        }
        twin.scrollTo({ ...to, behavior: 'instant' });
      } catch {}
    }
  };
  const follow = ({ cell, area }) => (area ? areaFollow(cell, area) : scrollFollow(cell));
  const followScroll = (cell, area = null) => {
    sync.pending.set(area ?? cell, { cell, area });
    if (sync.timer) return;
    const flush = () => {
      const jobs = [...sync.pending.values()];
      sync.pending.clear();
      jobs.forEach(follow);
    };
    flush();
    const tick = () => {
      if (!sync.pending.size) {
        sync.timer = null;
        return;
      }
      flush();
      sync.timer = setTimeout(tick, 30);
    };
    sync.timer = setTimeout(tick, 30);
  };
