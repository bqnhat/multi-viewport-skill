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
