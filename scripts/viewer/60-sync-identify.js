  const sync = { actor: null, at: 0, reason: '', pending: new Map(), timer: null, gen: 0 };
  const overlayScope = cfg.syncOverlay ?? '.v-overlay--active, [role="dialog"], [role="menu"], [role="listbox"]';
  const actionable =
    'button, a[href], input, select, textarea, label, summary, [role="button"], [role="tab"], [role="link"], [role="option"], [role="menuitem"], [role="checkbox"], [role="radio"], [role="switch"], .v-field, .v-list-item, [tabindex]:not([tabindex="-1"])';
  const scrollControls = cfg.syncScrollControls ?? '.v-slide-group__next, .v-slide-group__prev';
  const valueTypes = new Set([
    'text',
    'search',
    'email',
    'tel',
    'url',
    'number',
    'password',
    'date',
    'datetime-local',
    'month',
    'time',
    'week',
  ]);
  const holdsValue = (el) => /^(TEXTAREA|SELECT)$/.test(el.tagName) || (el.tagName === 'INPUT' && valueTypes.has(el.type));
  const clean = (text) =>
    String(text ?? '')
      .replace(/\s+/g, ' ')
      .trim();
  const shown = (w, el) => el.getClientRects().length > 0 && w.getComputedStyle(el).visibility !== 'hidden';
  const nameOf = (el) =>
    /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)
      ? clean(
          el.getAttribute('aria-label') ||
            el.labels?.[0]?.textContent ||
            el.closest('.v-input, .v-field')?.querySelector('label')?.textContent ||
            el.placeholder ||
            el.name,
        )
      : clean(el.getAttribute('aria-label') || el.getAttribute('alt') || el.textContent.slice(0, 400)).slice(0, 80) ||
        clean(el.getAttribute('title') || el.getAttribute('href'));
  const kindOf = (el) => {
    const role = el.getAttribute('role');
    const tag = el.tagName.toLowerCase();
    return { sel: role ? `[role="${role}"]` : tag, type: tag === 'input' ? el.type : null, role: role ?? tag };
  };
  const peersOf = (w, key, scoped = true) =>
    [...w.document.querySelectorAll(key.sel)].filter(
      (el) =>
        (key.type == null || el.type === key.type) &&
        (key.children == null || el.childElementCount === key.children) &&
        nameOf(el) === key.name &&
        (!scoped || !!el.closest(overlayScope) === key.overlay) &&
        shown(w, el),
    );
  const identify = (w, el, { shape = false } = {}) => {
    const key = { ...kindOf(el), name: nameOf(el), overlay: !!el.closest(overlayScope), children: shape ? el.childElementCount : null };
    const at = peersOf(w, key).indexOf(el);
    key.nth = at >= 0 ? at : null;
    key.label = `${key.role}${key.name ? ` "${key.name.slice(0, 30)}"` : ''}`;
    return key;
  };
  const pick = (peers, nth) => (nth == null ? null : peers[nth]) ?? (peers.length === 1 && !nth ? peers[0] : null);
  const typed = (key) => key.sel === 'textarea' || key.sel === 'select' || (key.sel === 'input' && valueTypes.has(key.type));
  const locate = (w, key) => {
    const peers = peersOf(w, key);
    const found = pick(peers, key.nth);
    if (found || peers.length || !typed(key)) return found;
    const loose = peersOf(w, key, false);
    return loose.length === 1 ? loose[0] : null;
  };
  const keyId = (key) => JSON.stringify([key.sel, key.type, key.name, key.overlay, key.nth]);
  const locateSoon = async (cell, key, timeout = 2000) => {
    const id = keyId(key);
    cell.syncMissed ??= new Map();
    const end = Date.now() + (Date.now() - (cell.syncMissed.get(id) ?? 0) < 10000 ? 0 : timeout);
    for (;;) {
      if (!hookOn(cell)) return null;
      const found = locate(cell.frame.contentWindow, key);
      if (found) cell.syncMissed.delete(id);
      else if (timeout && Date.now() > end) cell.syncMissed.set(id, Date.now());
      if (found || Date.now() > end) return found;
      await sleep(100);
    }
  };
