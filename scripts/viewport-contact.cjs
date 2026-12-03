const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const safe = (s) => String(s).replace(/[^\w.-]+/g, '_');
const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const MODE_TITLE = { bars: 'Browser bars shown', screen: 'Full screen' };
const MAX_SHEET_HEIGHT = 8000;

function verdict(row, { problemsOf, unsure } = {}) {
  const problems = [];
  if (row.error) problems.push(`error: ${row.error}`);
  if (row.note === 'NOT-OPEN') problems.push('not open');
  if (row.hScroll > 0) problems.push(`h-scroll ${row.hScroll}px`);
  for (const v of row.vh ?? []) problems.push(`${v.value} overflows ${v.overflowOnPhone}px on a phone`);
  const extra = problemsOf?.(row);
  if (extra) problems.push(...[].concat(extra));
  if (problems.length) return { state: 'ng', problems };
  if (unsure?.(row)) return { state: 'unsure', problems: ['API answer missing or page not settled'] };
  return { state: 'ok', problems: [] };
}

function build({ title, cases, frames, rows, scale = 0.5, problemsOf, unsure, hasShot = () => true }) {
  const count = { ok: 0, ng: 0, unsure: 0 };
  const sections = [];
  for (const c of cases) {
    const mine = rows.filter((r) => r.case === c.name);
    if (!mine.length) continue;
    const groups = [];
    for (const mode of [...new Set(frames.map((f) => f.mode))]) {
      const figures = [];
      for (const f of frames.filter((x) => x.mode === mode)) {
        const row = mine.find((r) => r.frame === f.key);
        if (!row) continue;
        const v = verdict(row, { problemsOf, unsure });
        count[v.state]++;
        const width = Math.round(f.width * scale);
        const height = Math.round(f.height * scale);
        const file = `shots/${safe(c.name)}/${f.key}${row.error ? '-error' : ''}.png`;
        const picture = hasShot(file)
          ? `<img src="${escapeHtml(file)}" width="${width}" height="${height}" alt="">`
          : `<div class="none" style="width:${width}px;height:${height}px">no screenshot</div>`;
        const text = v.state === 'ok' ? 'OK' : `${v.state === 'ng' ? 'NG' : 'UNSURE'}: ${v.problems.join('; ')}`;
        figures.push(
          `<figure class="${v.state}" style="width:${width}px">${picture}<figcaption><b>${f.width}×${f.height}</b> ${escapeHtml(f.device)}<span>${escapeHtml(text)}</span></figcaption></figure>`,
        );
      }
      if (figures.length) groups.push(`<h3>${escapeHtml(MODE_TITLE[mode] ?? mode)}</h3><div class="row">${figures.join('')}</div>`);
    }
    sections.push(
      `<section data-case="${escapeHtml(c.name)}"><h2>${escapeHtml(c.name)} <small>${escapeHtml(c.path ?? '')}</small></h2>${groups.join('')}</section>`,
    );
  }
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>
html{background:#fff}
body{margin:0;padding:16px;width:max-content;font:13px/1.4 system-ui,sans-serif;color:#1b1f24}
h1{font-size:16px;margin:0 0 4px}
p{margin:0 0 12px;color:#5f6368}
section{padding:12px;margin:0 0 16px;border:1px solid #d0d5dd;border-radius:6px;background:#fff;width:max-content}
h2{font-size:14px;margin:0 0 8px}
h2 small{font-weight:400;color:#5f6368}
h3{font-size:12px;margin:8px 0 6px;color:#5f6368;font-weight:600}
.row{display:flex;gap:12px;align-items:flex-start}
figure{margin:0;flex:none}
figure img,figure .none{display:block;box-sizing:content-box;border:2px solid #8a93a0}
figure .none{background:#f1f3f4;color:#5f6368;display:flex;align-items:center;justify-content:center}
figure.ng img,figure.ng .none{border-color:#b00020}
figure.unsure img,figure.unsure .none{border-color:#b26a00}
figcaption{margin-top:4px;font-size:12px;overflow-wrap:anywhere}
figcaption span{display:block;font-weight:600;color:#1b7f3b}
figure.ng figcaption span{color:#b00020}
figure.unsure figcaption span{color:#b26a00}
</style>
</head>
<body>
<h1>${escapeHtml(title)}</h1>
<p>${count.ok} OK · ${count.ng} NG · ${count.unsure} unsure</p>
${sections.join('\n')}
</body>
</html>
`;
  return { html, count, cases: sections.length };
}

async function write({ browser, out, ...options }) {
  const built = build({ ...options, hasShot: (file) => fs.existsSync(path.join(out, file)) });
  const file = path.join(out, 'contact.html');
  fs.writeFileSync(file, built.html);
  const dir = path.join(out, 'contact');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(path.join(out, 'contact.png'), { force: true });
  if (!built.cases) return { html: file, count: built.count, cases: 0, images: [], sheet: null };
  fs.mkdirSync(dir, { recursive: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  try {
    const page = await context.newPage();
    await page.goto(pathToFileURL(file).href);
    await page.waitForFunction(() => [...document.images].every((img) => img.complete));
    const size = await page.evaluate(() => ({ width: document.body.offsetWidth, height: document.body.offsetHeight }));
    await page.setViewportSize({ width: Math.max(320, size.width), height: 800 });
    const images = [];
    for (const section of await page.locator('section').all()) {
      const image = path.join(dir, `${safe(await section.getAttribute('data-case'))}.png`);
      await section.screenshot({ path: image });
      images.push(image);
    }
    let sheet = null;
    if (size.height <= MAX_SHEET_HEIGHT) {
      sheet = path.join(out, 'contact.png');
      await page.screenshot({ path: sheet, fullPage: true });
    }
    return { html: file, count: built.count, cases: built.cases, images, sheet };
  } finally {
    await context.close();
  }
}

module.exports = { verdict, build, write, safe };
