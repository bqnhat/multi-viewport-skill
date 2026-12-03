  const watchLead = ({ cell, cw, on }) => {
    for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
      on(type, (event) => {
        if (event.isTrusted)
          takeLead(cell, type === 'keydown' || (type === 'pointerdown' && event.pointerType !== 'touch' && !onScrollbar(cw, event)));
      });
    }
    on('pointerdown', (event) => {
      if (event.isTrusted && event.pointerType === 'touch') cell.syncTouch = [event.clientX, event.clientY];
    });
    on('pointerup', (event) => {
      if (
        event.isTrusted &&
        event.pointerType === 'touch' &&
        cell.syncTouch &&
        Math.hypot(event.clientX - cell.syncTouch[0], event.clientY - cell.syncTouch[1]) < 12
      )
        takeLead(cell, true);
    });
  };
  const watchDrag = ({ cell, cw, d, on }) => {
    if (cfg.dragScroll === false) return;
    let drag = null;
    let swallowClick = false;
    const stop = () => {
      if (drag?.area) d.documentElement.style.userSelect = '';
      drag = null;
    };
    on('pointerdown', (event) => {
      swallowClick = false;
      const plain = event.isTrusted && event.pointerType === 'mouse' && event.button === 0;
      drag = plain && !event.target.closest?.('input, textarea, select, [contenteditable], [draggable="true"], [role="slider"]')
        ? { x: event.clientX, y: event.clientY, target: event.target, area: null }
        : null;
    });
    on('pointermove', (event) => {
      if (!drag) return;
      if (!(event.buttons & 1)) {
        stop();
        return;
      }
      const dx = event.clientX - drag.x;
      if (!drag.area) {
        if (Math.abs(dx) < 6 || Math.abs(dx) < Math.abs(event.clientY - drag.y)) return;
        drag.area = scroller(cw, drag.target, axes[0]);
        if (!drag.area) {
          drag = null;
          return;
        }
        d.documentElement.style.userSelect = 'none';
        cw.getSelection()?.removeAllRanges();
      }
      drag.area.scrollLeft -= dx;
      drag.x = event.clientX;
      takeLead(cell, false);
    });
    on('pointerup', () => {
      swallowClick = !!drag?.area;
      stop();
    });
    on('click', (event) => {
      if (!swallowClick) return;
      swallowClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    });
  };
  const watchPress = ({ cell, cw, d, on, finishDown }) => {
    on('pointerdown', (event) => {
      if (!event.isTrusted) return;
      if (sync.hoverNext) flushHover();
      const before = d.activeElement;
      cell.syncDown = {
        before,
        key: d.hasFocus() && before instanceof cw.HTMLElement && before !== d.body ? identify(cw, before) : null,
        release: null,
        focus: false,
      };
    });
    for (const type of ['pointerup', 'pointercancel']) {
      on(type, (event) => {
        const down = cell.syncDown;
        if (!event.isTrusted || !down) return;
        setTimeout(() => {
          if (cell.syncDown !== down) return;
          cell.syncDown = null;
          finishDown(down);
        }, 80);
      });
    }
  };
  const watchHover = ({ cell, on }) => {
    on('mouseover', (event) => {
      if (event.isTrusted && isGrid() && sel.sync.act) hoverSoon(cell, event.target);
    });
    on('mouseout', (event) => {
      if (event.isTrusted && !event.relatedTarget && isGrid() && sel.sync.act) hoverSoon(cell, null);
    });
  };
  const patchFocus = ({ cell, cw }) => {
    cell.syncBusy = Math.max(cell.syncBusy ?? 0, Date.now() + 3000);
    const proto = cw.HTMLElement.prototype;
    const nativeFocus = proto.focus;
    const nativeBlur = proto.blur;
    proto.focus = function (...args) {
      if (!led(cell) || !this.matches(focusable) || this.disabled) return nativeFocus.apply(this, args);
      hold(cell, this);
    };
    proto.blur = function (...args) {
      if (cell.syncFocus === this) return drop(cell);
      return nativeBlur.apply(this, args);
    };
  };
  const watchScroll = ({ cell, cw, d, on }) => {
    on('scroll', (event) => {
      if (!isGrid() || !sel.sync.scroll || !acting(cell)) return;
      if (event.target === d) followScroll(cell);
      else if (event.target instanceof cw.Element) followScroll(cell, event.target);
    });
  };
  const watchClick = ({ cell, cw, d, on, finishDown }) => {
    on('click', (event) => {
      if (!event.isTrusted) return;
      const down = cell.syncDown;
      cell.syncDown = null;
      if (!isGrid() || !sel.sync.act) return;
      const hit = event.target.closest?.(actionable) ?? event.target;
      if ((sel.sync.scroll && event.target.closest?.(scrollControls)) || (hit.tagName === 'LABEL' && hit.control) || !actsAllowed()) {
        if (down) finishDown(down);
        return;
      }
      const box = hit.matches?.('input[type="checkbox"], input[type="radio"]') ? hit : null;
      const el = box && !shown(cw, box) && box.labels?.[0] ? box.labels[0] : hit;
      const want = box?.checked;
      const plain = !event.target.closest?.(actionable);
      const after = d.activeElement;
      const moved = !!down && (down.before !== after || down.focus);
      const afterKey = moved && after instanceof cw.HTMLElement && after !== d.body ? identify(cw, after) : null;
      const key = identify(cw, el);
      replay(
        cell,
        key,
        key.label,
        (w, target) => {
          const twin = target?.tagName === 'LABEL' ? target.control : target;
          if (box && twin?.checked === want) return;
          press(w, target ?? w.document.body, () => {
            if (!moved) return;
            const follower = cells.find((other) => other.frame.contentWindow === w);
            if (!afterKey) return follower && drop(follower);
            if (d.activeElement === after) locate(w, afterKey)?.focus({ preventScroll: true });
          });
        },
        { first: down?.key ?? null, ...(plain ? { anyway: true, timeout: 0 } : {}) },
      );
    });
  };
  const watchValues = ({ cell, cw, d, on }) => {
    for (const type of ['input', 'change']) {
      on(type, (event) => {
        const el = event.target;
        if (!event.isTrusted || !isGrid() || !sel.sync.act || !holdsValue(el) || !actsAllowed()) return;
        const key = identify(cw, el);
        const value = el.value;
        const id = `${type} ${keyId(key)}`;
        const focused = d.activeElement === el;
        replay(
          cell,
          key,
          `${key.label} = "${String(value).slice(0, 20)}"`,
          (w, target) => {
            if (focused && d.activeElement === el) target.focus({ preventScroll: true });
            setValue(target, value);
            target.dispatchEvent(new w.Event(type, { bubbles: true }));
          },
          { wait: false, id, soft: type === 'change' },
        );
      });
    }
  };
  const watchFocus = ({ cell, on, mirror }) => {
    on('focusin', (event) => {
      if (!event.isTrusted) return;
      if (led(cell) && Date.now() <= (cell.syncBusy ?? 0)) {
        if (cell.syncFocus !== event.target) drop(cell);
        cell.syncFocus = event.target;
        cell.syncHeld = sync.held = (sync.held ?? 0) + 1;
        giveBack(sync.owner, cell);
        return;
      }
      if (led(cell)) {
        if (cell.syncFocus === event.target) cell.syncFocus = null;
        else drop(cell);
        takeLead(cell, true);
      }
      cell.syncActive = event.target;
      if (cell.syncDown) cell.syncDown.focus = true;
      else mirror(event.target);
    });
  };
  const watchBlur = ({ cell, d, on }) => {
    for (const type of ['blur', 'focusout']) {
      on(type, (event) => {
        if (!event.isTrusted) return;
        if (sync.holding?.includes(cell) || (cell.syncFocus === event.target && sync.owner !== cell))
          return event.stopImmediatePropagation();
        if (type !== 'focusout' || sync.owner !== cell) return;
        const left = event.target;
        const held = sync.held ?? 0;
        const down = cell.syncDown;
        setTimeout(() => {
          if (sync.owner !== cell || (d.hasFocus() && d.activeElement === left)) return;
          if (down && cell.syncDown === down) return void (down.release = held);
          if (cell.syncActive === left) cell.syncActive = null;
          releaseAll(held);
        }, 0);
      });
    }
  };
  const watchKeys = ({ cell, cw, d, on }) => {
    on('keydown', (event) => {
      if (!event.isTrusted || !isGrid() || !sel.sync.act || !(event.key in keyCodes) || !actsAllowed()) return;
      const focus = d.activeElement && d.activeElement !== d.body ? d.activeElement : null;
      const key = focus ? identify(cw, focus) : null;
      replay(
        cell,
        key,
        `${event.key}${key ? ` on ${key.label}` : ''}`,
        (w, target) => {
          const held = cells.find((other) => other.frame.contentWindow === w)?.syncFocus;
          const into = target ?? (held?.isConnected ? held : w.document.body);
          const init = {
            key: event.key,
            code: event.code,
            keyCode: keyCodes[event.key],
            which: keyCodes[event.key],
            bubbles: true,
            cancelable: true,
          };
          const kept = into.dispatchEvent(new w.KeyboardEvent('keydown', init));
          into.dispatchEvent(new w.KeyboardEvent('keyup', init));
          if (kept && event.key === 'Enter' && into.tagName === 'INPUT' && into.form && !defaultButton(w, into.form))
            into.form.requestSubmit?.();
        },
        { anyway: true },
      );
    });
  };
  const watchUrl = ({ cell, cw, on }) => {
    const moved = () => {
      const href = hrefOf(cw);
      const expected = cell.syncUrl;
      cell.syncUrl = null;
      if (expected === href) return;
      if (isGrid() && sel.sync.url && (acting(cell, 5000) || owning(cell, 5000))) followUrl(cell);
    };
    for (const name of ['pushState', 'replaceState']) {
      const native = cw.history[name];
      cw.history[name] = function (...args) {
        const result = native.apply(this, args);
        moved();
        return result;
      };
    }
    on('popstate', moved);
  };
  const watchNavigation = ({ cell, cw }) => {
    cell.nextHref = null;
    const arm = (tries) => {
      const router = routerOf(cw.document);
      if (!router) {
        if (tries > 0) cw.setTimeout(() => arm(tries - 1), 100);
        return;
      }
      router.beforeEach((to, from, next) => {
        cell.nextHref = to.fullPath;
        next?.();
      });
      router.afterEach(() => {
        cell.nextHref = null;
      });
    };
    arm(300);
  };
  const attachSync = (cell, cw) => {
    const d = cw.document;
    cell.syncFocus = cell.syncHover = cell.syncActive = cell.syncDown = null;
    const on = (type, handler) =>
      cw.addEventListener(type, handler, { capture: true, passive: type === 'scroll' || type === 'wheel' || type === 'touchstart' });
    const mirror = (source) => {
      if (sync.owner !== cell || !isGrid() || !sel.sync.act || !(source instanceof cw.HTMLElement) || source === d.body) return;
      replay(
        cell,
        identify(cw, source),
        '',
        (w, target) => d.activeElement === source && d.hasFocus() && target.focus({ preventScroll: true }),
        { wait: false, soft: true, quiet: true },
      );
    };
    const finishDown = (down) => {
      if (down.release != null) releaseAll(down.release);
      if (down.focus) mirror(d.activeElement);
    };
    const link = { cell, cw, d, on, mirror, finishDown };
    watchLead(link);
    watchDrag(link);
    watchPress(link);
    watchHover(link);
    patchFocus(link);
    watchScroll(link);
    watchClick(link);
    watchValues(link);
    watchFocus(link);
    watchBlur(link);
    watchKeys(link);
    watchUrl(link);
    watchNavigation(link);
  };

