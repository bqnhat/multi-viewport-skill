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

