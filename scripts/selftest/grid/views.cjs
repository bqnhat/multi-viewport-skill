const { SHARED, sleep } = require('./env.cjs');

const rotateFrame = async ({ page, check, counts, all }) => {
  const turned = await page.evaluate(async () => {
    const state = window.__vpViewer.rotate('390x844');
    await new Promise((r) => setTimeout(r, 200));
    const c = window.__vpViewer.ctx('390x844');
    return {
      cell: state.cells.find((cell) => cell.size === '390x844'),
      inner: [c.w.innerWidth, c.w.innerHeight],
      W: c.W,
      H: c.H,
      landscape: c.landscape,
      overlay: !!c.find('.v-overlay--active'),
      rotated: window.__vpViewer.selection().rotated,
    };
  });
  check(
    'a frame turns to landscape in place, with no API call',
    turned.cell.landscape &&
      turned.cell.frameSize === '844x340' &&
      turned.inner.join('x') === '844x340' &&
      turned.landscape &&
      turned.overlay &&
      turned.rotated.join() === '390x844' &&
      all(counts(SHARED), 1),
    JSON.stringify(turned),
  );
  const back = await page.evaluate(() => window.__vpViewer.rotate('390x844').cells.find((cell) => cell.size === '390x844'));
  check('the same button turns it back to portrait', !back.landscape && back.frameSize === '390x664', JSON.stringify(back));
};

const zoomFrame = async ({ page, check, counts, all }) => {
  const zoomed = await page.evaluate(async () => {
    const v = window.__vpViewer;
    const before = v.state().cells.map((cell) => [cell.size, cell.scale]);
    v.zoomFrame('390x844', 100);
    const big = v.zoomFrame('390x844', '+').cells.find((cell) => cell.size === '390x844');
    const smaller = v.zoomFrame('390x844', '-').cells.find((cell) => cell.size === '390x844');
    const others = v
      .state()
      .cells.filter((cell) => cell.size !== '390x844')
      .map((cell) => [cell.size, cell.scale]);
    const c = v.ctx('390x844');
    const inner = [c.w.innerWidth, c.w.innerHeight];
    const saved = v.selection().frameZoom;
    const reset = v.zoomFrame('390x844', null).cells.find((cell) => cell.size === '390x844');
    return { before, big, smaller, others, inner, saved, reset };
  });
  check(
    'a frame zooms on its own, keeps its page size and sends no API call',
    zoomed.big.zoom === 125 &&
      zoomed.big.scale === 1.25 &&
      zoomed.smaller.zoom === 100 &&
      zoomed.saved['390x844'] === 100 &&
      zoomed.inner.join('x') === '390x664' &&
      zoomed.others.every(([size, scale]) => scale === zoomed.before.find(([s]) => s === size)[1]) &&
      zoomed.reset.zoom === null &&
      all(counts(SHARED), 1),
    JSON.stringify(zoomed),
  );
  return zoomed.before;
};

const showAlone = async ({ page, check, counts, all }, before) => {
  const alone = await page.evaluate(async () => {
    const v = window.__vpViewer;
    const on = v.focus('360x640');
    const c = v.ctx('360x640');
    const inner = [c.w.innerWidth, c.w.innerHeight];
    const hidden = v
      .state()
      .cells.filter((cell) => !cell.shown)
      .map((cell) => cell.size);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    return {
      focus: on.focus,
      cell: on.cells.find((cell) => cell.size === '360x640'),
      inner,
      hidden,
      after: v.state().focus,
      shownAfter: v.state().cells.every((cell) => cell.shown),
    };
  });
  check(
    'one frame is shown alone and larger, Esc returns, no reload or API call',
    alone.focus === '360x640' &&
      alone.cell.shown &&
      alone.cell.scale > before.find(([s]) => s === '360x640')[1] &&
      alone.inner.join('x') === '360x560' &&
      alone.hidden.length === 2 &&
      alone.after === null &&
      alone.shownAfter &&
      all(counts(SHARED), 1),
    JSON.stringify(alone),
  );
};

const frameControls = async (t) => {
  await rotateFrame(t);
  await showAlone(t, await zoomFrame(t));
};

const urlSync = async ({ page, check, server, frameAt, spot, routesNow, until }) => {
  await page.evaluate(() => window.__vpViewer.select({ sync: { act: false, url: true } }));
  await frameAt(0).locator('#go').click();
  await sleep(1500);
  const routes = await page.evaluate(() =>
    window.__vpViewer.state().cells.map((cell) => window.__vpViewer.ctx(cell.size).d.body.dataset.route),
  );
  check(
    'a route change in one frame moves every frame there, through the app router',
    routes.every((r) => r === '/other?x=1'),
    JSON.stringify(routes),
  );
  const [older, newer] = [await spot(0, '#iconlink'), await spot(1, '#go2')];
  await page.mouse.click(...older);
  await page.mouse.click(...newer);
  const raced = await until(routesNow, (list) => list.every((r) => r === '/second'), 3000);
  check(
    'when two frames navigate one right after the other, every frame ends at the newer place',
    raced.every((r) => r === '/second'),
    JSON.stringify(raced),
  );

  await page.evaluate(() => window.__vpViewer.select({ sync: { act: true, url: false } }));
  await page.evaluate(() => {
    document.querySelectorAll('iframe')[1].src = 'about:blank';
  });
  await sleep(300);
  await frameAt(0).locator('#count').click();
  await sleep(1200);
  const guarded = await page.evaluate(() => ({
    sync: window.__vpViewer.state().sync,
    counts: window.__vpViewer
      .state()
      .cells.filter((c) => c.hook)
      .map((c) => window.__vpViewer.ctx(c.size).d.querySelector('#count').dataset.count),
  }));
  check(
    'actions turn themselves off when a frame loses its write block',
    !guarded.sync.act && /write block/.test(guarded.sync.reason) && guarded.counts.join() === '2,2',
    JSON.stringify(guarded),
  );
  await page.evaluate(() => window.__vpViewer.select({ sync: { scroll: false, url: false, act: false } }));
  check('no write reached the server during sync', !server().paths['/api/update-thing'], JSON.stringify(server().paths));
};

const selection = async ({ page, check, server, counts, all }) => {
  await page.evaluate(() => window.__vpViewer.select({ frame: 'screen' }));
  const state2 = await page.evaluate(() => window.__vpViewer.state());
  check(
    'changing the frame mode sends no API call',
    all(counts(SHARED), 1) && state2.cells.every((c) => c.loaded && c.note === 'open') && state2.cells[0].frameSize === '360x640',
    JSON.stringify(server().paths),
  );

  const resized = (sizes) =>
    page.evaluate(async (list) => {
      const frames = () => [...document.querySelectorAll('iframe')];
      const before = new Map(frames().map((f) => [f.style.width + f.style.height, f.contentDocument]));
      const state = await window.__vpViewer.select({ sizes: list });
      return { state, kept: frames().filter((f) => before.get(f.style.width + f.style.height) === f.contentDocument).length };
    }, sizes);
  const fewer = await resized(['360x640', '820x1180']);
  const state3 = fewer.state;
  check(
    'choosing fewer sizes shows 2 frames and sends no API call',
    all(counts(SHARED), 1) && state3.cells.length === 2 && state3.size === '360x640',
    JSON.stringify(state3.cells.map((c) => c.size)),
  );
  check('choosing fewer sizes keeps the other frames loaded', fewer.kept === 2, JSON.stringify(fewer.kept));

  const more = await resized(['360x640', '390x844', '820x1180']);
  check(
    'adding a size loads only the new frame, in size order',
    all(counts(SHARED), 1) &&
      more.kept === 2 &&
      more.state.cells.map((c) => c.size).join() === '360x640,390x844,820x1180' &&
      more.state.cells.every((c) => c.loaded && c.hook && c.note === 'open'),
    JSON.stringify({ kept: more.kept, cells: more.state.cells.map((c) => [c.size, c.loaded, c.hook, c.note]) }),
  );

  await resized(['360x640']);
  const quick = await page.evaluate(async () => {
    const first = document.querySelector('iframe').contentDocument;
    const v = window.__vpViewer;
    const started = v.select({ sizes: ['360x640', '390x844'] });
    await v.select({ sizes: ['360x640', '390x844', '820x1180'] });
    await started;
    return {
      kept: document.querySelector('iframe').contentDocument === first,
      cells: v.state().cells.map((c) => [c.size, c.loaded, c.hook, c.note]),
    };
  });
  check(
    'sizes switched on in quick succession all load, the first frame stays',
    all(counts(SHARED), 1) &&
      quick.kept &&
      quick.cells.length === 3 &&
      quick.cells.every(([, loaded, hook, note]) => loaded && hook && note === 'open'),
    JSON.stringify(quick),
  );

  await page.evaluate(() => window.__vpViewer.reload());
  check('Reload fetches each call once more', all(counts(SHARED), 2), JSON.stringify(server().paths));

  const moved = await page.evaluate(async () => {
    const docs = [...document.querySelectorAll('iframe')].map((f) => f.contentDocument);
    const state = await window.__vpViewer.select({ page: 'Other' });
    const frames = [...document.querySelectorAll('iframe')];
    return {
      kept: frames.every((f, i) => f.contentDocument === docs[i]),
      paths: frames.map((f) => f.contentWindow.location.pathname),
      notes: state.cells.map((c) => c.note),
      share: state.share,
    };
  });
  check(
    'another page moves every frame with its router, without reloading',
    all(counts(SHARED), 2) && moved.kept && moved.paths.every((p) => p === '/other') && moved.notes.every((n) => n === 'open'),
    JSON.stringify({ moved, paths: server().paths }),
  );
  check('another page starts with no stored answers', moved.share.calls === 0 && moved.share.sent === 0, JSON.stringify(moved.share));

  const reloaded = await page.evaluate(async () => {
    const frames = () => [...document.querySelectorAll('iframe')];
    const docs = frames().map((f) => f.contentDocument);
    for (const f of frames()) delete f.contentDocument.querySelector('#app').__vue_app__;
    await window.__vpViewer.select({ page: 'Home' });
    return frames().every((f, i) => f.contentDocument !== docs[i]);
  });
  check('another page reloads every frame when a frame has no router', reloaded && all(counts(SHARED), 3), JSON.stringify(server().paths));

  const single = await page.evaluate(() => window.__vpViewer.select({ view: 'single' }));
  check(
    'single view loads one frame without sharing',
    all(counts(SHARED), 4) && single.view === 'single' && !('share' in single) && single.hook && single.note === 'open',
    JSON.stringify({ view: single.view, note: single.note }),
  );
};

const sweepRun = async ({ page, check, server, read }) => {
  const sweep = await page.evaluate(
    async ({ sweep }) => {
      const started = (0, eval)(sweep.trim().replace(/;\s*$/, ''))({
        pages: ['Home'],
        measure: (c) => ({ overlay: !!c.find('.v-overlay--active') }),
      });
      for (let i = 0; i < 300 && !window.__vpSweep?.finished; i++) await new Promise((r) => setTimeout(r, 100));
      return { started, run: window.__vpSweep, after: window.__vpViewer.selection() };
    },
    { sweep: read('viewport-sweep.txt') },
  );
  check(
    'the sweep measures every size in single view and restores the selection',
    sweep.started.total === 3 &&
      sweep.run.finished &&
      !sweep.run.errors.length &&
      sweep.run.results.every((r) => r.overlay && r.note === 'open') &&
      sweep.after.view === 'single',
    JSON.stringify({ started: sweep.started, errors: sweep.run?.errors, after: sweep.after }),
  );
  check('no write reached the server at any point', !server().paths['/api/update-thing'], JSON.stringify(server().paths));
};

module.exports = { frameControls, urlSync, selection, sweepRun };
