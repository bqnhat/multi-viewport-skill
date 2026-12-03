(async (cfg = {}) => {
  const label = cfg.label ?? location.origin;
  const sizes = cfg.sizes ?? [
    ['Android (Galaxy A/S)', 360, 800, 720, 776],
    ['iPhone SE 2/3', 375, 667, 548, 647],
    ['iPhone X / 13 mini', 375, 812, 635, 765],
    ['iPhone 12–16', 390, 844, 664, 797],
    ['iPhone 16 Pro', 402, 874, 690, 827],
    ['Pixel / large Android', 412, 915, 835, 891],
    ['iPhone XR / 11', 414, 896, 715, 849],
    ['iPhone Plus / Pro Max', 430, 932, 739, 873],
    ['iPhone 16 Pro Max', 440, 956, 760, 897],
    ['iPad mini', 768, 1024, 954, 1000],
    ['iPad 10 / Air', 820, 1180, 1110, 1156],
    ['iPad Pro 12.9', 1024, 1366, 1296, 1342],
  ];
  const frames = ['bars', 'screen'];
  const views = ['single', 'grid'];
  const zooms = ['fit', '50', '75', '100'];
  const zoomSteps = [25, 35, 50, 75, 100, 125, 150];
  const gridDefault = cfg.gridSizes ?? ['360x800', '375x667', '430x932', '768x1024', '1024x1366'];
  const dims = (index, frameMode, landscape = false) => {
    const [device, W, H, barsH = H, lvh = H] = sizes[index];
    if (!landscape) return { device, W, H: frameMode === 'screen' ? H : barsH, screenH: H, barsH, lvh, landscape };
    const turnedBarsH = W - Math.min(50, H - barsH);
    return { device, W: H, H: frameMode === 'screen' ? W : turnedBarsH, screenH: W, barsH: turnedBarsH, lvh: W, landscape };
  };
  const pages = cfg.pages ?? [{ name: 'Home', path: '/' }];
  const scenarios = cfg.scenarios ?? [];
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const R = Math.round;

  if (!window.__vpHostPage) {
    return {
      installed: false,
      reason: `this tab is not the viewer host; navigate it to ${location.origin}/node_modules/vp-viewer/index.htm (multi-viewport scripts/viewer-host.mjs) and run again`,
    };
  }
  let hookSrc = cfg.hook ? `(${cfg.hook.toString()})` : null;
  try {
    if (hookSrc) localStorage.setItem('__vpHookSrc', hookSrc);
    else hookSrc = localStorage.getItem('__vpHookSrc');
  } catch {}
  if (!hookSrc) return { installed: false, reason: 'pass hook: (<write-block-hook.js>) on the first run in this origin' };

  window.__vpViewer?.destroy();

  let cells = [];
  let share = null;
  let installs = 0;
  let lateInstalls = 0;
  let token = 0;
  let busy = false;

  const shareSkip = new RegExp(cfg.shareSkip ?? '(^|/)(login|download-[\\w-]+)$');
  const newShare = (page) => ({
    page,
    store: new Map(),
    perKey: new Map(),
    passed: new Map(),
    sockets: new Map(),
    sent: 0,
    served: 0,
    wsReal: 0,
    wsAttached: 0,
  });
  const endShare = () => {
    if (!share) return;
    for (const hub of share.sockets.values()) {
      try {
        hub.real.close();
      } catch {}
    }
    share = null;
  };
  const headerOf = (raw, name) => {
    const wanted = String(name).toLowerCase();
    const values = raw
      .split(/\r?\n/)
      .filter((line) => line.slice(0, line.indexOf(':')).trim().toLowerCase() === wanted)
      .map((line) => line.slice(line.indexOf(':') + 1).trim());
    return values.length ? values.join(', ') : null;
  };
  const headersAt = (record) =>
    record.headers.replace(/^date:[^\r\n]*/im, (line) => {
      const sentAt = Date.parse(line.slice(5));
      return Number.isNaN(sentAt) ? line : `date: ${new Date(sentAt + Date.now() - record.at).toUTCString()}`;
    });
  const badAnswer = (record) =>
    record.status >= 500 || record.status === 429 || /text\/html/i.test(headerOf(record.headers, 'content-type') ?? '');
  const shareKeyOf = (st, cw, method, url, body) => {
    if (!st) return null;
    let target;
    try {
      target = new URL(String(url), cw.location.href);
    } catch {
      return null;
    }
    const verb = String(method ?? 'GET').toUpperCase();
    const reads = verb === 'GET' || verb === 'HEAD';
    const shareable =
      /^https?:$/.test(target.protocol) && !shareSkip.test(target.pathname) && (body == null || (!reads && typeof body === 'string'));
    if (shareable) return `${verb} ${target.href} ${body ?? ''}`;
    const label = `${verb} ${target.pathname}`;
    st.passed.set(label, (st.passed.get(label) ?? 0) + 1);
    return null;
  };
  const lead = (st, key, pending) => {
    let settle;
    let fail;
    const promise = new Promise((resolve, reject) => {
      settle = resolve;
      fail = reject;
    });
    promise.catch(() => {});
    const drop = () => {
      if (st.store.get(key) === promise) st.store.delete(key);
    };
    st.store.set(key, promise);
    st.sent++;
    st.perKey.set(key, (st.perKey.get(key) ?? 0) + 1);
    const owner = {
      settle: (record) => {
        pending.delete(owner);
        if (badAnswer(record)) setTimeout(drop, 10000);
        settle({ ...record, at: Date.now() });
      },
      fail: () => {
        pending.delete(owner);
        drop();
        fail(new Error('shared request failed'));
      },
    };
    pending.add(owner);
    return owner;
  };
  const socketEvents = ['open', 'message', 'error', 'close'];
  const socketHub = (st, key, href, protocols) => {
    const known = st.sockets.get(key);
    if (known && known.real.readyState <= 1) return known;
    const fresh = { real: protocols === undefined ? new WebSocket(href) : new WebSocket(href, protocols), mirrors: new Set(), log: [] };
    for (const type of socketEvents) {
      fresh.real.addEventListener(type, (event) => {
        if (type === 'message' && fresh.log.push(event) > 200) fresh.log.shift();
        for (const mirror of [...fresh.mirrors]) if (mirror.live || type === 'close') mirror.deliver(type, event);
      });
    }
    st.sockets.set(key, fresh);
    st.wsReal++;
    return fresh;
  };
  const emitOn = (m, event) => {
    try {
      m.on[event.type]?.call(m.socket, event);
    } catch {}
    m.target.dispatchEvent(event);
  };
  const detachMirror = (m) => {
    if (m.closed) return;
    m.closed = true;
    m.hub.mirrors.delete(m.mirror);
    if (m.hub.mirrors.size) return;
    try {
      m.hub.real.close();
    } catch {}
  };
  const deliverTo = (m, type, event) => {
    if (m.closed) return;
    const { cw } = m;
    try {
      if (type === 'close') {
        m.closed = true;
        m.hub.mirrors.delete(m.mirror);
        emitOn(m, new cw.CloseEvent('close', { code: event.code, reason: event.reason, wasClean: event.wasClean }));
      } else if (type === 'message') emitOn(m, new cw.MessageEvent('message', { data: event.data, origin: event.origin }));
      else emitOn(m, new cw.Event(type));
    } catch {
      detachMirror(m);
    }
  };
  const socketFace = (m) => {
    const { hub, target } = m;
    const socket = {
      url: m.href,
      extensions: '',
      binaryType: 'blob',
      bufferedAmount: 0,
      CONNECTING: 0,
      OPEN: 1,
      CLOSING: 2,
      CLOSED: 3,
      get readyState() {
        return m.closed ? 3 : hub.real.readyState;
      },
      get protocol() {
        return hub.real.protocol;
      },
      addEventListener: (...args) => target.addEventListener(...args),
      removeEventListener: (...args) => target.removeEventListener(...args),
      dispatchEvent: (event) => target.dispatchEvent(event),
      send: (data) => {
        if (!m.closed && hub.real.readyState === 1 && [...hub.mirrors][0] === m.mirror) hub.real.send(data);
      },
      close: () => {
        if (m.closed) return;
        detachMirror(m);
        setTimeout(() => {
          try {
            emitOn(m, new m.cw.CloseEvent('close', { code: 1000, wasClean: true }));
          } catch {}
        }, 0);
      },
    };
    for (const type of socketEvents) {
      Object.defineProperty(socket, `on${type}`, {
        enumerable: true,
        get: () => m.on[type] ?? null,
        set: (handler) => {
          m.on[type] = typeof handler === 'function' ? handler : null;
        },
      });
    }
    return socket;
  };
  const mirrorSocket = (st, cw, url, protocols, leaving) => {
    const href = new URL(String(url), cw.location.href).href;
    const hub = socketHub(st, `${href} ${[].concat(protocols ?? []).join(',')}`, href, protocols);
    st.wsAttached++;
    const m = { cw, hub, href, target: new cw.EventTarget(), on: {}, closed: false, socket: null, mirror: null };
    m.mirror = { live: hub.real.readyState !== 1, deliver: (type, event) => deliverTo(m, type, event) };
    hub.mirrors.add(m.mirror);
    m.socket = socketFace(m);
    if (!m.mirror.live) {
      setTimeout(() => {
        m.mirror.live = true;
        m.mirror.deliver('open');
        for (const event of hub.log.slice()) m.mirror.deliver('message', event);
      }, 0);
    }
    leaving.push(() => detachMirror(m));
    return m.socket;
  };
  const release = (cell) => {
    for (const leave of cell.leaving.splice(0)) leave();
    for (const owner of [...cell.pending]) owner.fail();
  };

  const xhrFaked = {
    readyState: () => 4,
    status: (fake) => fake.status,
    statusText: (fake) => fake.statusText,
    responseText: (fake) => fake.text,
    response: (fake, xhr) => {
      if (xhr.responseType !== 'json') return fake.text;
      if (!('json' in fake)) {
        try {
          fake.json = JSON.parse(fake.text);
        } catch {
          fake.json = null;
        }
      }
      return fake.json;
    },
    responseURL: (fake) => fake.url,
  };
  const fakeXhrFields = (xhrProto, fakes) => {
    const native = {};
    for (const prop of Object.keys(xhrFaked)) {
      native[prop] = Object.getOwnPropertyDescriptor(xhrProto, prop).get;
      Object.defineProperty(xhrProto, prop, {
        configurable: true,
        enumerable: true,
        get() {
          const fake = fakes.get(this);
          return fake ? xhrFaked[prop](fake, this) : native[prop].call(this);
        },
      });
    }
    return native;
  };
  const patchXhrMethods = (xhrProto, { meta, fakes, nativeAllHeaders }) => {
    const nativeOpen = xhrProto.open;
    const nativeAbort = xhrProto.abort;
    const nativeHeader = xhrProto.getResponseHeader;
    xhrProto.open = function (method, url, ...rest) {
      meta.set(this, { method, url, async: rest[0] !== false });
      fakes.delete(this);
      return nativeOpen.call(this, method, url, ...rest);
    };
    xhrProto.abort = function () {
      const request = meta.get(this);
      if (request) request.aborted = true;
      return nativeAbort.call(this);
    };
    xhrProto.getAllResponseHeaders = function () {
      const fake = fakes.get(this);
      return fake ? headersAt(fake) : nativeAllHeaders.call(this);
    };
    xhrProto.getResponseHeader = function (name) {
      const fake = fakes.get(this);
      return fake ? headerOf(headersAt(fake), name) : nativeHeader.call(this, name);
    };
  };
  const countInflight = (cw) => {
    cw.__vpInflight++;
    let counted = true;
    return () => {
      if (!counted) return;
      counted = false;
      cw.__vpInflight--;
    };
  };
  const reuseXhr = (x, xhr, body, hit, done, current) => {
    const { cw, st } = x;
    st.served++;
    hit.then(
      (record) => {
        done();
        if (!current()) return;
        x.fakes.set(xhr, { ...record });
        for (const [type, EventType] of [
          ['readystatechange', cw.Event],
          ['load', cw.ProgressEvent],
          ['loadend', cw.ProgressEvent],
        ]) {
          try {
            xhr.dispatchEvent(new EventType(type));
          } catch {}
        }
      },
      () => {
        done();
        st.served--;
        if (current()) sendXhr(x, xhr, body);
      },
    );
  };
  const settleXhr = (x, xhr, owner) => {
    const { native } = x;
    xhr.addEventListener(
      'loadend',
      () => {
        const status = native.status.call(xhr);
        if (!status) return owner.fail();
        const json = xhr.responseType === 'json';
        owner.settle({
          status,
          statusText: native.statusText.call(xhr),
          headers: x.nativeAllHeaders.call(xhr),
          text: json ? JSON.stringify(native.response.call(xhr)) : native.responseText.call(xhr),
          url: native.responseURL.call(xhr),
        });
      },
      { once: true },
    );
  };
  const sendXhr = (x, xhr, body) => {
    const { cw, st, meta } = x;
    const request = meta.get(xhr);
    const replayable = request?.async && ['', 'text', 'json'].includes(xhr.responseType);
    const key = request ? shareKeyOf(st, cw, request.method, request.url, replayable ? body : {}) : null;
    const done = countInflight(cw);
    const direct = () => {
      xhr.addEventListener('loadend', done, { once: true });
      try {
        return x.nativeSend.call(xhr, body);
      } catch (error) {
        done();
        throw error;
      }
    };
    if (!key) return direct();
    const current = () => !request.aborted && meta.get(xhr) === request;
    const hit = st.store.get(key);
    if (hit) {
      reuseXhr(x, xhr, body, hit, done, current);
      return undefined;
    }
    const owner = lead(st, key, x.pending);
    settleXhr(x, xhr, owner);
    try {
      return direct();
    } catch (error) {
      owner.fail();
      throw error;
    }
  };
  const patchXhr = (cw, st, pending) => {
    const xhrProto = cw.XMLHttpRequest.prototype;
    const x = {
      cw,
      st,
      pending,
      nativeSend: xhrProto.send,
      nativeAllHeaders: xhrProto.getAllResponseHeaders,
      meta: new WeakMap(),
      fakes: new WeakMap(),
    };
    x.native = fakeXhrFields(xhrProto, x.fakes);
    patchXhrMethods(xhrProto, x);
    xhrProto.send = function (body) {
      return sendXhr(x, this, body);
    };
  };
  const answerOf = (cw, record) => {
    const headers = headersAt(record)
      .split(/\r?\n/)
      .filter((line) => line.includes(':'))
      .map((line) => [line.slice(0, line.indexOf(':')).trim(), line.slice(line.indexOf(':') + 1).trim()]);
    const response = new cw.Response([204, 205, 304].includes(record.status) ? null : record.text, {
      status: record.status,
      statusText: record.statusText,
      headers,
    });
    Object.defineProperty(response, 'url', { value: record.url });
    return response;
  };
  const sharedFetch = (f, key, input, init) => {
    const { cw, st } = f;
    const hit = st.store.get(key);
    if (hit) {
      st.served++;
      return hit.then(
        (record) => answerOf(cw, record),
        () => {
          st.served--;
          return sharedFetch(f, key, input, init);
        },
      );
    }
    const owner = lead(st, key, f.pending);
    return f.nativeFetch.call(cw, input, init).then(
      (response) => {
        if (!/json|javascript|xml|text\/(?!event-stream)/i.test(response.headers.get('content-type') ?? '')) owner.fail();
        else {
          response
            .clone()
            .text()
            .then(
              (text) =>
                owner.settle({
                  status: response.status,
                  statusText: response.statusText,
                  headers: [...response.headers].map(([name, value]) => `${name}: ${value}\r\n`).join(''),
                  text,
                  url: response.url,
                }),
              () => owner.fail(),
            );
        }
        return response;
      },
      (error) => {
        owner.fail();
        throw error;
      },
    );
  };
  const patchFetch = (cw, st, pending) => {
    const f = { cw, st, pending, nativeFetch: cw.fetch };
    cw.fetch = (input, init) => {
      const isRequest = input instanceof cw.Request;
      const method = String(init?.method ?? (isRequest ? input.method : 'GET')).toUpperCase();
      const body = isRequest && !['GET', 'HEAD'].includes(method) ? {} : (init?.body ?? null);
      const key = shareKeyOf(st, cw, method, isRequest ? input.url : input, body);
      cw.__vpInflight++;
      return (key ? sharedFetch(f, key, input, init) : f.nativeFetch.call(cw, input, init)).finally(() => cw.__vpInflight--);
    };
  };
  const addStyle = (d, css) => {
    const style = d.createElement('style');
    style.textContent = css;
    (d.head ?? d.documentElement).appendChild(style);
  };
  const instantAnimate = (cw) => {
    const nativeAnimate = cw.Element.prototype.animate;
    cw.Element.prototype.animate = function (keyframes, options) {
      const zeroed = typeof options === 'object' && options ? { ...options, duration: 0, delay: 0, endDelay: 0 } : 0;
      const animation = nativeAnimate.call(this, keyframes, zeroed);
      try {
        animation.finish();
      } catch {}
      return animation;
    };
  };
  const timedFrames = (cw) => {
    const nativeRaf = cw.requestAnimationFrame.bind(cw);
    const nativeCancel = cw.cancelAnimationFrame.bind(cw);
    const pending = new Map();
    let nextId = 0;
    cw.requestAnimationFrame = (cb) => {
      const id = ++nextId;
      const fire = (t) => {
        const entry = pending.get(id);
        if (!entry) return;
        pending.delete(id);
        nativeCancel(entry.raf);
        cw.clearTimeout(entry.timer);
        cb(t ?? cw.performance.now());
      };
      pending.set(id, { raf: nativeRaf(fire), timer: cw.setTimeout(() => fire(), 32) });
      return id;
    };
    cw.cancelAnimationFrame = (id) => {
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      nativeCancel(entry.raf);
      cw.clearTimeout(entry.timer);
    };
  };
  const freezeMotion = (cw, d) => {
    addStyle(
      d,
      '*, *::before, *::after { transition-duration: 0s !important; transition-delay: 0s !important; animation-duration: 0s !important; animation-delay: 0s !important; }',
    );
    instantAnimate(cw);
    timedFrames(cw);
  };
  let viteSocket = null;
  let viteReloadTimer = null;
  const openPages = () => {
    const followed = isGrid() && sel.sync.url ? cells.find((cell) => cell.nextHref)?.nextHref : null;
    return new Map(
      cells
        .filter((cell) => hookOn(cell) && cell.frame.contentWindow.location.pathname !== cfg.loginPath)
        .map((cell) => [cell.size, cell.nextHref ?? followed ?? hrefOf(cell.frame.contentWindow)]),
    );
  };
  const scheduleViteReload = () => {
    clearTimeout(viteReloadTimer);
    viteReloadTimer = setTimeout(() => render({ fresh: true, at: openPages() }), 100);
  };
  const reloadWhenViteIsBack = async (socket) => {
    while (viteSocket === socket) {
      await sleep(1000);
      if (viteSocket !== socket) return;
      try {
        await fetch(location.origin, { cache: 'no-store' });
      } catch {
        continue;
      }
      viteSocket = null;
      scheduleViteReload();
      return;
    }
  };
  const styleRequest = /\.(css|less|sass|scss|styl|stylus|pcss|postcss|sss)(?:$|\?)/;
  const forwardStyleUpdates = (updates) => {
    const styles = updates.filter((update) => update.type === 'css-update' || styleRequest.test(update.path));
    if (!styles.length) return;
    const event = { data: JSON.stringify({ type: 'update', updates: styles }) };
    for (const cell of cells) if (hookOn(cell)) cell.frame.contentWindow.__vpHmrListeners?.forEach((listener) => listener(event));
  };
  const watchViteReload = (href, protocols) => {
    if (viteSocket && viteSocket.readyState <= WebSocket.OPEN) return;
    const socket = new WebSocket(href, protocols);
    let opened = false;
    socket.addEventListener('open', () => (opened = true));
    socket.addEventListener('message', (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (payload.type === 'full-reload') scheduleViteReload();
        if (payload.type === 'update') forwardStyleUpdates(payload.updates);
      } catch {}
    });
    socket.addEventListener('close', (event) => opened && !event.wasClean && reloadWhenViteIsBack(socket));
    viteSocket = socket;
  };
  const stopViteWatchers = () => {
    clearTimeout(viteReloadTimer);
    const socket = viteSocket;
    viteSocket = null;
    socket?.close();
  };
  const patchSocket = (cw, st, leaving) => {
    const NativeSocket = cw.WebSocket;
    cw.WebSocket = new Proxy(NativeSocket, {
      construct: (target, args) => {
        if (cfg.blockHmr !== false && /^vite-/.test(String(args[1] ?? ''))) {
          cw.__vpHmrStubbed = (cw.__vpHmrStubbed ?? 0) + 1;
          watchViteReload(String(args[0]), args[1]);
          const listeners = (cw.__vpHmrListeners = []);
          return {
            url: String(args[0]),
            readyState: 0,
            CONNECTING: 0,
            OPEN: 1,
            CLOSING: 2,
            CLOSED: 3,
            addEventListener(type, listener) {
              if (type === 'message') listeners.push(listener);
            },
            removeEventListener() {},
            send() {},
            close() {},
          };
        }
        return st ? mirrorSocket(st, cw, args[0], args[1], leaving) : Reflect.construct(target, args);
      },
    });
  };
  const frameWindow = (frame) => {
    try {
      const cw = frame.contentWindow;
      if (!cw || cw.location.href === 'about:blank' || !cw.document.body || cw.__writeBlock) return null;
      return cw;
    } catch {
      return null;
    }
  };
  const install = (cell) => {
    const cw = frameWindow(cell.frame);
    if (!cw) return;
    release(cell);
    const st = share;
    const { pending, leaving } = cell;
    const d = cw.document;
    const late = d.readyState === 'complete' || !!d.querySelector('#app')?.__vue_app__ || !!d.querySelector('#app')?.__vue__;
    if (cfg.hideScrollbars !== false) addStyle(d, '* { scrollbar-width: none; }');
    if (cfg.freezeMotion !== false) freezeMotion(cw, d);
    if (cfg.blockHmr !== false || st) patchSocket(cw, st, leaving);
    cw.__vpInflight = 0;
    patchXhr(cw, st, pending);
    patchFetch(cw, st, pending);
    cw.performance.setResourceTimingBufferSize?.(5000);
    cw.eval(hookSrc)({ ...cfg.hookConfig, label: `${label} viewer` });
    attachSync(cell, cw);
    cell.docState = { doc: d, late, at: new Date().toISOString() };
    installs++;
    if (late) lateInstalls++;
  };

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
  const pinned = (w, el, stop = w.document.body) => {
    for (let node = el; node && node !== stop; node = node.parentElement)
      if (/fixed|sticky/.test(w.getComputedStyle(node).position)) return true;
    return false;
  };
  const axes = [
    { pos: 'scrollLeft', size: 'scrollWidth', view: 'clientWidth', edge: 'left', overflow: 'overflowX' },
    { pos: 'scrollTop', size: 'scrollHeight', view: 'clientHeight', edge: 'top', overflow: 'overflowY' },
  ];
  const scrollsOn = (w, el, axis) => el[axis.size] > el[axis.view] && /(auto|scroll)/.test(w.getComputedStyle(el)[axis.overflow]);
  const scroller = (w, el, axis) => {
    for (let node = el; node && node !== w.document.body; node = node.parentElement) if (scrollsOn(w, node, axis)) return node;
    return null;
  };
  const boxed = (w, el) => !!scroller(w, el, axes[1]);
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
  const overflows = (w, el) => axes.some((axis) => scrollsOn(w, el, axis));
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
  const hrefOf = (w) => w.location.pathname + w.location.search + w.location.hash;
  const routerOf = (d) => {
    const root = d.querySelector('#app');
    return root?.__vue_app__?.config?.globalProperties?.$router ?? root?.__vue__?.$router ?? null;
  };
  const followUrl = (leader) => {
    setTimeout(() => {
      for (const cell of followers(leader)) {
        queueOn(cell, async () => {
          await sleep(150);
          if (!hookOn(leader) || !hookOn(cell) || !sel.sync.url || (sync.actor !== leader && sync.owner !== leader)) return;
          const lw = leader.frame.contentWindow;
          const href = hrefOf(lw);
          if (cfg.loginPath && lw.location.pathname === cfg.loginPath) return;
          const w = cell.frame.contentWindow;
          if (hrefOf(w) === href) return;
          cell.syncUrl = href;
          cell.syncNote = `↪ ${href.length > 60 ? `${href.slice(0, 59)}…` : href}`;
          const router = routerOf(w.document);
          if (router) router.push(href).catch(() => {});
          else w.location.assign(href);
          const open = (win) =>
            [...win.document.querySelectorAll('.v-overlay--active, [role="dialog"]')].filter((el) => shown(win, el)).length;
          for (let extra = open(w) - open(lw); extra > 0; extra--) {
            const into = w.document.activeElement ?? w.document.body;
            into.dispatchEvent(
              new w.KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true, cancelable: true }),
            );
          }
          paint();
        });
      }
    }, 0);
  };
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
