const fs = require('fs');
const path = require('path');

const PAGE_TOOLS_FILE = path.join(__dirname, '..', 'viewer', '35-page-tools.js');
const PAGE_TOOLS = fs.readFileSync(PAGE_TOOLS_FILE, 'utf8');

const FREEZE = `(() => {
  const css = '*, *::before, *::after { transition-duration: 0s !important; transition-delay: 0s !important; animation-duration: 0s !important; animation-delay: 0s !important; scrollbar-width: none; }';
  const add = () => {
    const style = document.createElement('style');
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
  };
  if (document.documentElement) add();
  else document.addEventListener('readystatechange', add, { once: true });
  const nativeAnimate = Element.prototype.animate;
  Element.prototype.animate = function (keyframes, options) {
    const zeroed = typeof options === 'object' && options ? { ...options, duration: 0, delay: 0, endDelay: 0 } : 0;
    const animation = nativeAnimate.call(this, keyframes, zeroed);
    try {
      animation.finish();
    } catch {}
    return animation;
  };
  if (navigator.sendBeacon) navigator.sendBeacon = () => true;
})();`;

const HELPERS = `(() => {
${PAGE_TOOLS}
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const tools = pageTools(document, window, sleep);
  const visible = tools.visible;
  const find = (selector, text) => tools.find(selector, { text });
  const waitFor = async (selector, text, timeout) => tools.waitUntil(selector, { text }, Date.now() + timeout);
  const setState = (key, value) => {
    const app = document.querySelector('#app').__vue_app__;
    const seen = new Set();
    let n = 0;
    const walk = (v) => {
      if (!v || typeof v !== 'object' || seen.has(v)) return;
      seen.add(v);
      const c = v.component;
      if (c) {
        if (c.setupState && Object.prototype.hasOwnProperty.call(c.setupState, key)) {
          c.setupState[key] = value;
          n++;
        }
        walk(c.subTree);
      }
      if (v.suspense) walk(v.suspense.activeBranch);
      if (Array.isArray(v.children)) v.children.forEach(walk);
      if (Array.isArray(v.dynamicChildren)) v.dynamicChildren.forEach(walk);
    };
    walk(app._instance.subTree);
    return n;
  };
  const vhRisk = (lvh, limit = 30) =>
    vhScan(document, visible, lvh, limit, (el, prop, value, grows, frameH) => {
      const r = el.getBoundingClientRect();
      const overflowOnPhone = Math.max(0, Math.round(r.bottom + grows - frameH));
      return { cls: String(el.className).slice(0, 60), prop, value, bottom: Math.round(r.bottom), grows, overflowOnPhone };
    });
  window.__vpRun = { visible, find, waitFor, setState, vhRisk };
})();`;

const STABLE = async ({ sel, imgs }) => {
  if (document.fonts && document.fonts.status !== 'loaded') return false;
  const inView = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  };
  if (imgs && [...document.querySelectorAll('.v-overlay--active img')].some((img) => !img.complete && inView(img))) return false;
  const snap = () =>
    JSON.stringify([
      document.documentElement.scrollWidth,
      ...[...document.querySelectorAll(sel)].map((el) => {
        const r = el.getBoundingClientRect();
        return [r.x, r.y, r.width, r.height];
      }),
    ]);
  const frame = () =>
    new Promise((resolve) => {
      requestAnimationFrame(() => resolve());
      setTimeout(resolve, 50);
    });
  const end = performance.now() + 500;
  let prev = snap();
  let same = 0;
  while (performance.now() < end) {
    await frame();
    const now = snap();
    same = now === prev ? same + 1 : 0;
    prev = now;
    if (same >= 3) return true;
  }
  return false;
};

module.exports = { PAGE_TOOLS_FILE, FREEZE, HELPERS, STABLE };
