((cfg = {}) => {
  if (window.__writeBlock) return { installed: false, reason: 'already installed', label: window.__writeBlock.label };

  const label = cfg.label ?? location.origin;
  const allow = cfg.allow ?? [/(^|\/)(get|search|download)-[\w-]+$/, /(^|\/)login$/];
  const deny = cfg.deny ?? [];
  const stubs = cfg.stubs ?? [];
  const patches = cfg.patch ?? [];
  const defaultStub = cfg.stubBody ?? '{}';
  const guardBlank = cfg.guardBlank ?? true;
  const logKey = '__writeBlockLog';
  const shared = {};
  const log = [];

  const persist = (entry) => {
    const stamped = { at: new Date().toISOString(), page: location.pathname + location.search, ...entry };
    log.push(stamped);
    try {
      const saved = JSON.parse(localStorage.getItem(logKey) || '[]');
      saved.push({ label, ...stamped });
      localStorage.setItem(logKey, JSON.stringify(saved.slice(-200)));
    } catch {}
    return stamped;
  };

  const pathOf = (url) => {
    try {
      return new URL(String(url), location.href).pathname;
    } catch {
      return String(url);
    }
  };

  const decide = (method, url) => {
    const target = String(url);
    if (deny.some((re) => re.test(target))) return 'block';
    if (String(method).toUpperCase() === 'GET') return 'pass';
    return allow.some((re) => re.test(pathOf(target))) ? 'pass' : 'block';
  };

  const stubFor = (url) => {
    const hit = stubs.find((s) => s.match.test(String(url)));
    return { status: hit?.status ?? 200, body: hit?.body ?? defaultStub };
  };

  const secretKey = /pass|secret|token|(^|_)sid$|authori|account_?(info|no|number)/i;
  const redact = (value) => {
    if (Array.isArray(value)) return value.map(redact);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, secretKey.test(k) ? '[redacted]' : redact(v)]));
    }
    return value;
  };

  const parseBody = (body) => {
    if (body == null) return null;
    if (typeof body !== 'string') return `[${Object.prototype.toString.call(body)}]`;
    try {
      return redact(JSON.parse(body));
    } catch {
      return `[text ${body.length} chars]`;
    }
  };

  const XHR = XMLHttpRequest.prototype;
  const originalOpen = XHR.open;
  const originalSend = XHR.send;
  const nativeText = Object.getOwnPropertyDescriptor(XHR, 'responseText').get;

  XHR.open = function (method, url, ...rest) {
    this.__wbMethod = method;
    this.__wbUrl = String(url);
    return originalOpen.call(this, method, url, ...rest);
  };

  XHR.send = function (body) {
    const xhr = this;
    const url = xhr.__wbUrl;
    if (decide(xhr.__wbMethod, url) === 'block') {
      const entry = persist({ kind: 'blocked', via: 'xhr', method: xhr.__wbMethod, url, body: parseBody(body) });
      cfg.onBlocked?.(entry, shared);
      const { status, body: text } = stubFor(url);
      const define = (key, value) => Object.defineProperty(xhr, key, { value, configurable: true, writable: true });
      define('readyState', 4);
      define('status', status);
      define('statusText', status === 200 ? 'OK' : 'Stubbed');
      define('responseText', text);
      define('response', text);
      define('responseURL', url);
      define('getAllResponseHeaders', () => 'content-type: application/json\r\n');
      define('getResponseHeader', (h) => (/content-type/i.test(h) ? 'application/json' : null));
      setTimeout(() => {
        for (const type of ['readystatechange', 'load', 'loadend']) {
          try {
            xhr['on' + type]?.call(xhr, new Event(type));
          } catch {}
          try {
            xhr.dispatchEvent(new Event(type));
          } catch {}
        }
      }, 0);
      return;
    }
    const patch = patches.find((p) => p.match.test(url));
    if (patch) {
      Object.defineProperty(xhr, 'responseText', {
        configurable: true,
        get() {
          const raw = nativeText.call(this);
          if (!raw) return raw;
          try {
            return JSON.stringify(patch.fn(JSON.parse(raw), shared));
          } catch {
            return raw;
          }
        },
      });
    }
    return originalSend.call(this, body);
  };

  const originalFetch = window.fetch;
  window.fetch = function (input, init) {
    const url = input instanceof Request ? input.url : String(input);
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    if (decide(method, url) === 'block') {
      const entry = persist({ kind: 'blocked', via: 'fetch', method, url, body: parseBody(init?.body) });
      cfg.onBlocked?.(entry, shared);
      const { status, body } = stubFor(url);
      return Promise.resolve(new Response(body, { status, headers: { 'content-type': 'application/json' } }));
    }
    return originalFetch.call(this, input, init);
  };

  const originalBeacon = navigator.sendBeacon?.bind(navigator);
  if (originalBeacon) {
    navigator.sendBeacon = (url, data) => {
      if (decide('POST', url) === 'block') {
        persist({ kind: 'blocked', via: 'beacon', method: 'POST', url: String(url) });
        return true;
      }
      return originalBeacon(url, data);
    };
  }

  const formBlocked = (form, submitter) => {
    const method = (submitter?.getAttribute('formmethod') ?? form.getAttribute('method') ?? 'get').toUpperCase();
    const url = submitter?.hasAttribute('formaction') ? submitter.formAction : form.action;
    if (method === 'DIALOG' || decide(method, url) !== 'block') return false;
    const entry = persist({ kind: 'blocked', via: 'form', method, url: String(url) });
    try {
      cfg.onBlocked?.(entry, shared);
    } catch {}
    return true;
  };
  if (typeof HTMLFormElement !== 'undefined') {
    document.addEventListener(
      'submit',
      (event) => {
        if (event.target instanceof HTMLFormElement && formBlocked(event.target, event.submitter)) event.preventDefault();
      },
      true,
    );
    const originalSubmit = HTMLFormElement.prototype.submit;
    HTMLFormElement.prototype.submit = function () {
      if (!formBlocked(this)) return originalSubmit.call(this);
    };
  }

  if (guardBlank) {
    document.addEventListener(
      'click',
      (event) => {
        const anchor = event.target?.closest?.('a[target="_blank"]');
        if (!anchor) return;
        event.preventDefault();
        persist({ kind: 'blank-link-held', href: anchor.getAttribute('href') });
      },
      true,
    );
    const originalOpenWindow = window.open;
    window.open = function (url, ...rest) {
      persist({ kind: 'window-open-held', href: String(url) });
      return null;
    };
    window.open.__original = originalOpenWindow;
  }

  const marker = document.createElement('div');
  marker.textContent = `WRITE-BLOCK ON · ${label}`;
  marker.setAttribute('data-write-block', '');
  marker.style.cssText =
    'position:fixed;left:8px;bottom:8px;z-index:2147483647;background:#b00020;color:#fff;font:12px/1.4 sans-serif;padding:2px 6px;border-radius:4px;pointer-events:none';
  document.body.appendChild(marker);

  const titlePrefix = '🔒 ';
  const keepTitle = () => {
    if (!document.title.startsWith(titlePrefix)) document.title = `${titlePrefix}${label}`;
    if (!document.body.contains(marker)) document.body.appendChild(marker);
  };
  keepTitle();
  setInterval(keepTitle, 1000);

  window.__writeBlock = {
    label,
    log,
    shared,
    report: () => ({
      label,
      blocked: log.filter((e) => e.kind === 'blocked').map(({ at, method, url, body }) => ({ at, method, path: pathOf(url), body })),
      held: log.filter((e) => e.kind !== 'blocked').map(({ at, kind, href }) => ({ at, kind, href })),
    }),
  };

  return { installed: true, label, allow: allow.map(String), deny: deny.map(String), guardBlank };
})
