import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST_PATH = '/node_modules/vp-viewer/index.htm';

const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>viewer host</title>
<style>body{margin:0;background:#dfe3ea;font:13px/1.5 system-ui,sans-serif;color:#1b1f24}#vp-msg{padding:16px;white-space:pre-wrap}</style>
</head>
<body>
<div id="vp-msg">Starting the viewer…</div>
<script>
window.__vpHostPage = true;
(async () => {
  const msg = document.getElementById('vp-msg');
  const show = (text) => { msg.textContent = text; document.title = 'viewer host — ' + text.split('\\n')[0]; };
  let viewerSrc = null;
  let bootSrc = null;
  try {
    viewerSrc = localStorage.getItem('__vpViewerSrc');
    bootSrc = localStorage.getItem('__vpBoot');
  } catch {}
  if (!viewerSrc || !bootSrc) {
    show('No viewer configured for this port yet.\\nRun step 2 of the multi-viewport skill on this page.');
    return;
  }
  const fresh = async (file, key, current) => {
    try {
      const response = await fetch('/node_modules/vp-viewer/' + file, { cache: 'no-store' });
      if (!response.ok) return current;
      const text = (await response.text()).trim().replace(/;\\s*$/, '');
      if (!text || text === current) return current;
      localStorage.setItem(key, text);
      return text;
    } catch {
      return current;
    }
  };
  viewerSrc = await fresh('viewport-viewer.txt', '__vpViewerSrc', viewerSrc);
  await fresh('write-block-hook.txt', '__vpHookSrc', localStorage.getItem('__vpHookSrc'));
  try {
    const result = await (0, eval)(viewerSrc)({ ...(0, eval)(bootSrc), resume: true });
    window.__vpBootResult = result;
    if (result && result.installed === false) show('Viewer not started: ' + result.reason);
  } catch (error) {
    show('Viewer boot failed: ' + (error && error.message ? error.message : error));
  }
})();
</script>
</body>
</html>
`;

const here = path.dirname(fileURLToPath(import.meta.url));

export function writeViewerHost(appDir, { hook } = {}) {
  const resolved = path.resolve(appDir);
  if (!existsSync(path.join(resolved, 'node_modules')))
    throw new Error(`${resolved} has no node_modules; pass the Vite app directory after installing it`);
  if (!hook || !existsSync(hook)) throw new Error('--hook <write-block hook file> is required and must exist');
  const dir = path.join(resolved, 'node_modules', 'vp-viewer');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'index.htm'), html);
  copyFileSync(path.join(here, 'viewport-viewer.js'), path.join(dir, 'viewport-viewer.txt'));
  copyFileSync(path.join(here, 'viewport-sweep.js'), path.join(dir, 'viewport-sweep.txt'));
  copyFileSync(hook, path.join(dir, 'write-block-hook.txt'));
  return { file: path.join(dir, 'index.htm'), url: `http://localhost:<port>${HOST_PATH}` };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const hookAt = args.indexOf('--hook');
  const hook = hookAt >= 0 ? args.splice(hookAt, 2)[1] : undefined;
  if (args.length !== 1 || !hook) {
    console.error('usage: node viewer-host.mjs <Vite app dir> --hook <write-block hook .js>');
    process.exit(1);
  }
  console.log(JSON.stringify(writeViewerHost(args[0], { hook })));
}
