  if (!window.__vpHostPage) {
    return {
      installed: false,
      reason: `this tab is not the viewer host; navigate it to ${location.origin}/node_modules/vp-viewer/index.htm (multi-viewport scripts/viewer-host.mjs) and run again`,
    };
  }
  let hookSrc = cfg.hook ? `(${cfg.hook.toString()})` : null;
  try {
    if (hookSrc) localStorage.setItem('__vpHookSrc', hookSrc);
    else hookSrc = localStorage.getItem('__vpHookSrc');
  } catch {}
  if (!hookSrc) return { installed: false, reason: 'pass hook: (<write-block-hook.js>) on the first run in this origin' };

  window.__vpViewer?.destroy();

  let cells = [];
  let share = null;
  let installs = 0;
  let lateInstalls = 0;
  let token = 0;
  let busy = false;

