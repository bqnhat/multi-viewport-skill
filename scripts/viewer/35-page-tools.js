  const pageTools = (d, w, sleep) => {
    const visible = (el) => el.getClientRects().length > 0 && w.getComputedStyle(el).visibility !== 'hidden';
    const find = (selector, o = {}) =>
      [...d.querySelectorAll(selector)].find(
        (el) =>
          (o.hidden || visible(el)) &&
          (o.text == null || el.textContent.trim() === o.text) &&
          (!o.within || el.closest(o.within)) &&
          (!o.notWithin || !el.closest(o.notWithin)),
      ) ?? null;
    const waitUntil = async (selector, o, end) => {
      for (;;) {
        const el = find(selector, o);
        if (el || Date.now() > end) return el;
        await sleep(100);
      }
    };
    return { visible, find, waitUntil };
  };
  const vhScan = (d, visible, lvh, limit, describe) => {
    const frameH = d.documentElement.clientHeight;
    const unit = /(-?[\d.]+)l?vh\b/;
    const props = ['height', 'max-height', 'min-height'];
    const found = [];
    const seen = new Set();
    const add = (el, prop, value) => {
      if (found.length >= limit || seen.has(el) || !value || !visible(el)) return;
      const m = value.match(unit);
      if (!m) return;
      seen.add(el);
      const grows = Math.round((Number(m[1]) * (lvh - frameH)) / 100);
      found.push(describe(el, prop, value, grows, frameH));
    };
    const walk = (rules) => {
      for (const rule of rules) {
        if (rule.cssRules && !rule.selectorText) {
          walk(rule.cssRules);
          continue;
        }
        if (!rule.selectorText || !rule.style) continue;
        for (const prop of props) {
          const value = rule.style.getPropertyValue(prop);
          if (!value || !unit.test(value)) continue;
          let els = [];
          try {
            els = d.querySelectorAll(rule.selectorText);
          } catch {}
          for (const el of els) add(el, prop, value);
        }
      }
    };
    for (const sheet of d.styleSheets) {
      try {
        walk(sheet.cssRules);
      } catch {}
    }
    for (const el of d.querySelectorAll('[style*="vh"]')) for (const prop of props) add(el, prop, el.style.getPropertyValue(prop));
    return found;
  };
