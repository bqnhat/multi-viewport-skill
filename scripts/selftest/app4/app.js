const API = 'http://127.0.0.1:4598';
const app = document.getElementById('app');
const out = (window.__app = { ws: [] });
const xhr = (method, path, body, responseType) =>
  new Promise((resolve) => {
    const request = new XMLHttpRequest();
    request.open(method, API + path);
    request.setRequestHeader('authorization', 'test-sid');
    if (body) request.setRequestHeader('content-type', 'application/json');
    if (responseType) request.responseType = responseType;
    request.onloadend = () =>
      resolve({
        status: request.status,
        text: responseType ? null : request.responseText,
        response: request.response,
        date: request.getResponseHeader('date'),
        type: request.getResponseHeader('content-type'),
        url: request.responseURL,
        state: request.readyState,
      });
    request.send(body ?? null);
  });
(async () => {
  const socket = new WebSocket(API.replace('http', 'ws') + '/ws', ['auth', 'tok']);
  socket.onopen = () => {
    out.wsOpen = true;
    socket.send('subscribe');
  };
  socket.onmessage = (event) => {
    out.ws.push(event.data);
    document.body.dataset.ws = event.data;
  };
  out.write = await xhr('POST', '/api/update-thing', '{"a":1}');
  const [a, list, empty, json, b, c, file] = await Promise.all([
    xhr('GET', '/api/get-a'),
    xhr('POST', '/api/get-list', JSON.stringify({ page: 1 })),
    xhr('POST', '/api/get-empty'),
    xhr('GET', '/api/get-json', null, 'json'),
    fetch(API + '/api/get-b?x=1').then(async (r) => ({ status: r.status, url: r.url, body: await r.json() })),
    fetch(API + '/api/search-c', { method: 'POST', body: '{"q":"x"}' }).then(async (r) => ({ status: r.status, body: await r.json() })),
    fetch(API + '/api/download-file').then((r) => r.status),
  ]);
  Object.assign(out, { a, list, empty, json, b, c, file });
  const main = document.createElement('div');
  main.className = 'main-content';
  main.innerHTML = '<div><button id="open">open</button><img src="' + API + '/img/p.png" width="20" height="20"><img src="' + API + '/img/q.png" width="20" height="20"></div>';
  app.appendChild(main);
  document.getElementById('open').onclick = () => {
    if (document.querySelector('.v-overlay--active')) return;
    const overlay = document.createElement('div');
    overlay.className = 'v-overlay v-overlay--active';
    overlay.innerHTML = '<div class="v-overlay__content">x<button class="wide-only">Print</button></div>';
    document.body.appendChild(overlay);
  };
  const tools = document.createElement('div');
  tools.className = 'tools';
  tools.innerHTML =
    '<button id="count" data-count="0">Count</button><button id="wide" class="wide-only">Wide only</button><button id="go">Go other</button><button id="go2">Go second</button><input id="q" aria-label="Query" data-mirror=""><label><input type="checkbox" id="agree"> Agree</label>';
  main.prepend(tools);
  const areas = document.createElement('div');
  areas.innerHTML =
    '<div class="v-table__wrapper"><div class="wide-row">' +
    Array.from({ length: 40 }, (_, i) => `<span>col ${i + 1}</span>`).join('') +
    '</div></div><div class="pane-list"><div class="head">Name</div>' +
    Array.from({ length: 60 }, (_, i) => `<div>row ${i + 1}</div>`).join('') +
    '</div>';
  tools.after(areas);
  const sections = document.createElement('div');
  sections.innerHTML = Array.from({ length: 30 }, (_, i) => `<div class="sec"><h2>Section ${i + 1}</h2><p>Body ${i + 1}</p></div>`).join('');
  main.appendChild(sections);
  const count = document.getElementById('count');
  count.onclick = () => (count.dataset.count = String(Number(count.dataset.count) + 1));
  const query = document.getElementById('q');
  query.addEventListener('input', () => (query.dataset.mirror = query.value));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') document.querySelector('.v-overlay--active')?.remove();
  });
  const route = () => (document.body.dataset.route = location.pathname + location.search);
  route();
  window.addEventListener('popstate', route);
  const router = { push: (href) => (history.pushState({}, '', href), route(), Promise.resolve()) };
  app.__vue_app__ = { config: { globalProperties: { $router: router } } };
  document.getElementById('go').onclick = () => router.push('/other?x=1');
  document.getElementById('go2').onclick = () => router.push('/second');
  const icons = document.createElement('div');
  icons.innerHTML = '<a class="icon" href="https://example.invalid/" target="_blank"></a><a id="iconlink" class="icon" href="/icon-route"></a>';
  tools.appendChild(icons);
  document.getElementById('iconlink').onclick = (event) => {
    event.preventDefault();
    router.push('/icon-route');
  };
  out.trusted = 0;
  out.blurs = 0;
  out.modalTrusted = 0;
  const closeFind = () => document.querySelectorAll('.find-layer, .sugg').forEach((el) => el.remove());
  const findField = () => {
    const input = document.createElement('input');
    input.placeholder = 'Keyword';
    let focused = false;
    const list = () => {
      document.querySelector('.sugg')?.remove();
      if (!focused || !input.value) return;
      const box = document.createElement('div');
      box.className = 'sugg';
      box.setAttribute('role', 'listbox');
      for (const tail of ['one', 'two', 'three']) {
        const option = document.createElement('div');
        option.setAttribute('role', 'option');
        option.textContent = `${input.value} ${tail}`;
        option.onmousedown = (event) => event.preventDefault();
        option.onclick = () => {
          closeFind();
          router.push(`/pick?x=${option.textContent}`);
        };
        box.appendChild(option);
      }
      document.body.appendChild(box);
    };
    input.addEventListener('focus', () => {
      focused = true;
      list();
    });
    input.addEventListener('blur', (event) => {
      if (event.isTrusted) out.blurs += 1;
      focused = false;
      list();
    });
    input.addEventListener('input', (event) => {
      if (event.isTrusted) out.trusted += 1;
      list();
    });
    return input;
  };
  const inline = document.createElement('span');
  inline.className = 'wide-only';
  inline.appendChild(findField());
  const find = document.createElement('button');
  find.id = 'find';
  find.className = 'narrow-only';
  find.setAttribute('aria-label', 'Find items');
  find.textContent = 'F';
  find.onclick = () => {
    if (document.querySelector('.find-layer')) return;
    const layer = document.createElement('div');
    layer.className = 'v-overlay v-overlay--active find-layer';
    const input = findField();
    layer.appendChild(input);
    document.body.appendChild(layer);
    setTimeout(() => input.focus(), 30);
  };
  const next = document.createElement('div');
  next.className = 'v-slide-group__next';
  next.dataset.n = '0';
  next.textContent = '>';
  next.onclick = () => {
    next.dataset.n = String(Number(next.dataset.n) + 1);
    document.querySelector('.v-table__wrapper').scrollBy({ left: 180, behavior: 'smooth' });
  };
  tools.append(find, inline, next);
  const bump = (el) => (el.dataset.n = String(Number(el.dataset.n) + 1));
  const extras = document.createElement('div');
  extras.className = 'extras';
  extras.innerHTML =
    '<form id="post" method="post" action="' +
    API +
    '/api/update-form"><button>Save form</button></form>' +
    '<form id="nameform" data-n="0"><input aria-label="Name"><button type="submit">Go</button></form>' +
    '<button id="del" data-n="0">Delete</button><button id="ask" class="wide-only">Remove it</button>' +
    [1, 2, 3].map((i) => `<div class="${i > 1 ? 'wide-only' : ''}"><button class="drop" data-n="0">Drop</button></div>`).join('') +
    '<button id="wide2" class="wide-only">Wide two</button><button id="wide3" class="wide-only">Wide three</button><input aria-label="Query2">' +
    '<input type="checkbox" id="t" style="display:none"><label for="t">Toggle</label>' +
    '<button id="modal">Modal</button><span class="step"><input aria-label="Boxes" value="0"><button class="minus" hidden>-</button><button class="plus" hidden>+</button></span>';
  main.appendChild(extras);
  const boxes = extras.querySelector('[aria-label="Boxes"]');
  const plus = extras.querySelector('.plus');
  const minus = extras.querySelector('.minus');
  const stepper = boxes.parentElement;
  const active = { focus: false, hover: false };
  const steppers = (change) => {
    Object.assign(active, change);
    plus.hidden = !(active.focus || active.hover);
    minus.hidden = plus.hidden;
  };
  stepper.addEventListener('mouseenter', () => steppers({ hover: true }));
  stepper.addEventListener('mouseleave', () => steppers({ hover: false }));
  stepper.addEventListener('focusin', () => steppers({ focus: true }));
  let inside = false;
  stepper.addEventListener('mousedown', () => (inside = true));
  stepper.addEventListener('click', () => (inside = false));
  out.boxBlurs = 0;
  out.boxRealBlurs = 0;
  stepper.addEventListener('focusout', (event) => {
    out.boxBlurs += 1;
    if (event.isTrusted) out.boxRealBlurs += 1;
    if (!inside && !stepper.contains(event.relatedTarget)) steppers({ focus: false });
  });
  plus.onmousedown = (event) => event.preventDefault();
  plus.onclick = () => (boxes.value = String(Number(boxes.value) + 1));
  minus.onclick = () => (boxes.value = String(Number(boxes.value) - 1));
  const nameform = document.getElementById('nameform');
  nameform.onsubmit = (event) => {
    event.preventDefault();
    bump(nameform);
  };
  const del = document.getElementById('del');
  del.onclick = () => bump(del);
  document.getElementById('ask').onclick = () => {
    const layer = document.createElement('div');
    layer.className = 'v-overlay v-overlay--active del-layer';
    layer.innerHTML = '<button>Delete</button>';
    layer.firstChild.onclick = () => layer.remove();
    document.body.appendChild(layer);
  };
  for (const drop of extras.querySelectorAll('.drop')) drop.onclick = () => bump(drop);
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.target.getAttribute?.('aria-label') !== 'Query2') return;
    document.body.dataset.searches = [document.body.dataset.searches, event.target.value].filter((x) => x != null).join(',');
  });
  document.getElementById('modal').onclick = () => {
    const dialog = document.createElement('dialog');
    dialog.innerHTML = '<input aria-label="Modal field">';
    dialog.firstChild.addEventListener('input', (event) => {
      if (event.isTrusted) out.modalTrusted += 1;
    });
    document.body.appendChild(dialog);
    dialog.showModal();
  };
})();
