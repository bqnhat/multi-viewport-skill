const { loadRun, pickApiMode, checkStamp, openSnapshot, launch, initState } = require('./run/setup.cjs');
const { openContexts } = require('./run/pages.cjs');
const { buildGroups } = require('./run/cases.cjs');
const { warmUp, loginProbe, runLanes, runQueue, rerunUnsure } = require('./run/schedule.cjs');
const { finish } = require('./run/report.cjs');

async function main() {
  const run = loadRun(process.argv.slice(2));
  pickApiMode(run);
  checkStamp(run);
  openSnapshot(run);
  await launch(run);
  initState(run);
  await openContexts(run);
  buildGroups(run);
  await warmUp(run);
  await loginProbe(run);
  const mainStart = Date.now();
  if (run.lanes) await runLanes(run);
  else await runQueue(run);
  const mainS = (Date.now() - mainStart) / 1000;
  const rerun = await rerunUnsure(run);
  await finish(run, { mainS, rerun });
}

main().catch((e) => {
  console.error(e.stack || e.message);
  process.exit(1);
});
