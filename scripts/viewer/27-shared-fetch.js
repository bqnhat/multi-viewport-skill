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
