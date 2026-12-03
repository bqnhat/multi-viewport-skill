const { openGrid } = require('./grid/env.cjs');
const { readers } = require('./grid/readers.cjs');
const { sharedTraffic } = require('./grid/share.cjs');
const { pageScroll, innerScroll } = require('./grid/scroll.cjs');
const { replayedInput, suggestions, missingControls } = require('./grid/actions.cjs');
const { fieldButtons, handOver, hoverAndToggle, scrollbarPress, touchInput, checkboxAndEscape } = require('./grid/focus.cjs');
const { focusHold, modalCarouselPost, queuedReplays } = require('./grid/hold.cjs');
const { frameControls, urlSync, selection, sweepRun } = require('./grid/views.cjs');

const PHASES = [
  sharedTraffic,
  frameControls,
  pageScroll,
  innerScroll,
  replayedInput,
  suggestions,
  missingControls,
  fieldButtons,
  handOver,
  hoverAndToggle,
  scrollbarPress,
  touchInput,
  checkboxAndEscape,
  focusHold,
  modalCarouselPost,
  queuedReplays,
  urlSync,
  selection,
  sweepRun,
];

async function main() {
  const [out, tag] = process.argv.slice(2);
  const grid = await openGrid(out, tag);
  const t = { ...grid, ...readers(grid.page) };
  try {
    for (const phase of PHASES) await phase(t);
  } catch (error) {
    t.check(
      'grid run completed',
      false,
      String(error.stack ?? error)
        .split('\n')
        .slice(0, 4)
        .join(' | '),
    );
  } finally {
    await grid.close();
  }
  const failed = grid.checks.filter(([, ok]) => !ok);
  for (const [name, , detail] of failed) console.log(`  ${name}: ${detail}`);
  console.log(
    `${failed.length ? 'FAIL' : 'PASS'} ${tag} (${grid.checks.length - failed.length} of ${grid.checks.length} checks)${failed.length ? `: ${failed.map(([name]) => name).join(', ')}` : ''}`,
  );
  process.exitCode = failed.length ? 1 : 0;
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});
