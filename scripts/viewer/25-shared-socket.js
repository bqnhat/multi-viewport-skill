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

