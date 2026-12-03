  const acting = (cell, within = 1500) => sync.actor === cell && Date.now() - sync.at <= within;
  const queueOn = (cell, job, busy = true) => {
    cell.syncChain = (cell.syncChain ?? Promise.resolve())
      .then(async () => {
        if (!busy) return job();
        cell.syncBusy = Infinity;
        try {
          await job();
        } finally {
          cell.syncBusy = Date.now() + 1500;
        }
      })
      .catch(() => {});
    return cell.syncChain;
  };
  const flash = (w, el) => {
    const r = el.getBoundingClientRect();
    const box = w.document.createElement('div');
    box.style.cssText = `position:fixed;left:${r.left - 3}px;top:${r.top - 3}px;width:${r.width + 6}px;height:${r.height + 6}px;border:2px solid #1e88e5;border-radius:4px;pointer-events:none;z-index:2147483647`;
    w.document.body.appendChild(box);
    setTimeout(() => box.remove(), 500);
  };
  const press = (w, el, between) => {
    const r = el.getBoundingClientRect();
    const at = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: w,
      clientX: r.left + r.width / 2,
      clientY: r.top + r.height / 2,
      button: 0,
    };
    const pointer = { ...at, pointerId: 1, isPrimary: true, pointerType: 'mouse' };
    el.dispatchEvent(new w.PointerEvent('pointerdown', pointer));
    el.dispatchEvent(new w.MouseEvent('mousedown', at));
    between?.();
    el.dispatchEvent(new w.PointerEvent('pointerup', pointer));
    el.dispatchEvent(new w.MouseEvent('mouseup', at));
    el.dispatchEvent(new w.MouseEvent('click', at));
  };
  const setValue = (el, value) => {
    for (let proto = Object.getPrototypeOf(el); proto; proto = Object.getPrototypeOf(proto)) {
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) return setter.call(el, value);
    }
    el.value = value;
  };
  const keyCodes = { Enter: 13, Escape: 27 };
  const submitters = 'button:not([type]), button[type="submit"], input[type="submit"], input[type="image"]';
  const defaultButton = (w, form) => {
    const first = [...form.elements].find((control) => control.matches(submitters));
    return first && shown(w, first) ? first : null;
  };
  const actsAllowed = () => {
    if (cells.every((cell) => statusOf(cell) !== 'lost')) return true;
    sel.sync.act = false;
    sync.gen++;
    releaseAll();
    unhoverAll();
    sync.reason = 'Actions turned off: a frame lost its write block';
    persist();
    paint();
    return false;
  };
  const settle = async (cell) => {
    await sleep(50);
    const end = Date.now() + 5000;
    while (hookOn(cell) && cell.frame.contentWindow.__vpInflight > 0 && Date.now() < end) await sleep(50);
  };
  const giveBack = (leader, cell) => {
    const lw = leader.frame.contentWindow;
    const kept = leader.syncActive?.isConnected ? leader.syncActive : null;
    sync.holding = [cell];
    try {
      lw.focus();
      kept?.focus({ preventScroll: true });
    } catch {
    } finally {
      sync.holding = null;
    }
  };
  const focusable = 'input, select, textarea, button, a[href], [tabindex], [contenteditable]';
  const fire = (cell, el, types) => {
    const w = cell.frame.contentWindow;
    try {
      for (const [type, bubbles] of types) el.dispatchEvent(new w.FocusEvent(type, { bubbles }));
    } catch {}
  };
  const drop = (cell) => {
    const held = cell.syncFocus;
    cell.syncFocus = null;
    if (held?.isConnected)
      fire(cell, held, [
        ['blur', false],
        ['focusout', true],
      ]);
  };
  const hold = (cell, el) => {
    if (cell.syncFocus === el) return;
    drop(cell);
    cell.syncFocus = el;
    cell.syncHeld = sync.held = (sync.held ?? 0) + 1;
    fire(cell, el, [
      ['focus', false],
      ['focusin', true],
    ]);
  };
  const releaseAll = (upTo = Infinity) => cells.forEach((cell) => (cell.syncHeld ?? 0) <= upTo && drop(cell));
  const led = (cell) => isGrid() && sel.sync.act && !!sync.owner && sync.owner !== cell && cells.includes(sync.owner) && hookOn(sync.owner);
  const takeLead = (cell, acts = false) => {
    sync.actor = cell;
    sync.at = Date.now();
    if (!acts) return;
    sync.ownedAt = sync.at;
    if (sync.owner === cell) return;
    const last = cells.includes(sync.owner) ? sync.owner : null;
    sync.owner = cell;
    const kept = cell.syncFocus?.isConnected ? cell.syncFocus : null;
    cell.syncFocus = null;
    if (!kept) return releaseAll();
    const lastDoc = last?.frame.contentDocument;
    const left = lastDoc?.hasFocus() && lastDoc.activeElement !== lastDoc.body ? lastDoc.activeElement : null;
    if (left) {
      last.syncFocus = left;
      last.syncHeld = sync.held = (sync.held ?? 0) + 1;
    }
    sync.holding = [last, cell];
    try {
      kept.focus({ preventScroll: true });
    } catch {
    } finally {
      sync.holding = null;
    }
  };
  const onScrollbar = (w, event) => {
    const root = w.document.documentElement;
    if (event.clientX >= root.clientWidth || event.clientY >= root.clientHeight) return true;
    const el = event.target;
    if (!(el instanceof w.HTMLElement) || !el.clientWidth) return false;
    const style = w.getComputedStyle(el);
    const box = el.getBoundingClientRect();
    const side = el.offsetWidth - el.clientWidth - el.clientLeft - parseFloat(style.borderRightWidth);
    const foot = el.offsetHeight - el.clientHeight - el.clientTop - parseFloat(style.borderBottomWidth);
    return (
      (side > 0 && event.clientX >= box.left + el.clientLeft + el.clientWidth) ||
      (foot > 0 && event.clientY >= box.top + el.clientTop + el.clientHeight)
    );
  };
  const owning = (cell, within) => sync.owner === cell && Date.now() - sync.ownedAt <= within;
  const replay = (
    leader,
    key,
    label,
    act,
    { wait = true, id = null, anyway = false, soft = false, quiet = false, first = null, busy = true, timeout = soft ? 0 : 2000 } = {},
  ) => {
    const gen = sync.gen;
    const live = () => gen === sync.gen && sel.sync.act;
    for (const cell of followers(leader)) {
      const job = { id, started: false, skip: false };
      if (id && cell.syncTail?.id === id && !cell.syncTail.started) cell.syncTail.skip = true;
      cell.syncTail = job;
      queueOn(
        cell,
        async () => {
          job.started = true;
          if (job.skip || !live()) return;
          if (first && sync.owner === leader && led(cell)) {
            const twin = locate(cell.frame.contentWindow, first);
            if (twin && cell.syncFocus !== twin) twin.focus({ preventScroll: true });
          }
          const target = key ? await locateSoon(cell, key, timeout) : null;
          if (!live() || (soft && key && !target)) return;
          const w = cell.frame.contentWindow;
          if (!hookOn(cell)) cell.syncNote = `skipped (no write block): ${label}`;
          else if (key && !target && !anyway) cell.syncNote = `missing: ${label}`;
          else {
            act(w, target);
            if (quiet) return;
            if (target) flash(w, target);
            cell.syncNote = `☝ ${label}`;
          }
          paint();
          if (wait) await settle(cell);
        },
        busy,
      );
    }
  };
  const chainOf = (el) => {
    const list = [];
    for (let node = el; node; node = node.parentElement) list.push(node);
    return list;
  };
  const point = (w, el, names, related, bubbles) => {
    try {
      for (const [name, type] of names)
        el.dispatchEvent(new w[type](name, { bubbles, cancelable: bubbles, composed: true, relatedTarget: related, view: w }));
    } catch {}
  };
  const outNames = [
    ['pointerout', 'PointerEvent'],
    ['mouseout', 'MouseEvent'],
  ];
  const leaveNames = [
    ['pointerleave', 'PointerEvent'],
    ['mouseleave', 'MouseEvent'],
  ];
  const overNames = [
    ['pointerover', 'PointerEvent'],
    ['mouseover', 'MouseEvent'],
  ];
  const enterNames = [
    ['pointerenter', 'PointerEvent'],
    ['mouseenter', 'MouseEvent'],
  ];
  const hoverTo = (cell, next, real = false) => {
    const w = cell.frame.contentWindow;
    const prev = cell.syncHover?.isConnected ? cell.syncHover : null;
    cell.syncHover = real ? null : next;
    if (prev === next) return;
    const from = prev ? chainOf(prev) : [];
    const to = next ? chainOf(next) : [];
    if (prev) {
      point(w, prev, outNames, next, true);
      for (const node of from) if (!to.includes(node)) point(w, node, leaveNames, next, false);
    }
    if (!next || real) return;
    point(w, next, overNames, prev, true);
    for (const node of to.reverse()) if (!from.includes(node)) point(w, node, enterNames, prev, false);
  };
  const hoverable =
    'button, a[href], input, select, textarea, summary, [role="button"], [role="tab"], [role="link"], [role="option"], [role="menuitem"], [role="checkbox"], [role="radio"], [role="switch"]';
  const hoverPath = (w, target) => {
    const steps = [];
    let node = target instanceof w.Element ? target : null;
    for (let depth = 0; node && node !== w.document.body && depth < 12 && steps.length < 3; depth++, node = node.parentElement) {
      if (!(node instanceof w.HTMLElement)) continue;
      const nearest = node.matches(hoverable) ? node : node.querySelector(hoverable);
      const inner = !nearest || shown(w, nearest) ? nearest : [...node.querySelectorAll(hoverable)].find((el) => shown(w, el));
      if (!inner) continue;
      let hops = 0;
      for (let up = inner; up !== node; up = up.parentElement) hops++;
      steps.push({ key: identify(w, inner), hops });
    }
    return steps;
  };
  const hoverTwin = (w, steps) => {
    for (const { key, hops } of steps) {
      let el = locate(w, key);
      for (let i = 0; el && i < hops; i++) el = el.parentElement;
      if (el) return el;
    }
    return null;
  };
  const flushHover = () => {
    clearTimeout(sync.hoverTimer);
    sync.hoverTimer = null;
    const next = sync.hoverNext;
    sync.hoverNext = null;
    if (!next || !cells.includes(next.cell) || !isGrid() || !sel.sync.act) return;
    const { cell, target } = next;
    const over = target?.isConnected ? target : null;
    if (cell.syncHover) hoverTo(cell, over, true);
    sync.hoverFrom = cell;
    const steps = over ? hoverPath(cell.frame.contentWindow, over) : [];
    replay(
      cell,
      null,
      '',
      (w) => {
        const follower = cells.find((other) => other.frame.contentWindow === w);
        if (!follower || sync.hoverFrom !== cell) return;
        follower.syncBusy = Math.max(follower.syncBusy ?? 0, Date.now() + 1500);
        hoverTo(follower, hoverTwin(w, steps));
      },
      { wait: false, id: 'hover', soft: true, quiet: true, busy: false },
    );
  };
  const hoverSoon = (cell, target) => {
    sync.hoverNext = { cell, target };
    sync.hoverTimer ??= setTimeout(flushHover, 25);
  };
  const unhoverAll = () => cells.forEach((cell) => hoverTo(cell, null));
