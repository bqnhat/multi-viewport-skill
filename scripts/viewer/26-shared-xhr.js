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
