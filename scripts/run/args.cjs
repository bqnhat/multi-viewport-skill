const fs = require('fs');
const path = require('path');

const VIEWER = path.join(__dirname, '..', 'viewport-viewer.js');

function readSizes() {
  const src = fs.readFileSync(VIEWER, 'utf8');
  const m = src.match(/const sizes = cfg\.sizes \?\? (\[[\s\S]*?\n {2}\]);/);
  if (!m) throw new Error('cannot read the default sizes from viewport-viewer.js');
  return Function(`return ${m[1]}`)();
}

function parseArgs(argv) {
  const out = {
    config: null,
    only: null,
    frames: null,
    sizes: null,
    shots: true,
    contact: true,
    warmup: true,
    casesAtOnce: null,
    lanes: true,
    rerun: true,
    staleOk: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--only') out.only = argv[++i].split(',');
    else if (a === '--frames') out.frames = argv[++i].split(',');
    else if (a === '--sizes') out.sizes = argv[++i].split(',');
    else if (a === '--landscape') out.landscape = argv[++i].split(',').filter((key) => key !== 'none');
    else if (a === '--no-shots') out.shots = false;
    else if (a === '--no-contact') out.contact = false;
    else if (a === '--no-warmup') out.warmup = false;
    else if (a === '--cases-at-once') out.casesAtOnce = Number(argv[++i]);
    else if (a === '--static') out.staticDir = argv[++i];
    else if (a === '--reuse') out.reuse = true;
    else if (a === '--fast') out.fast = true;
    else if (a === '--no-lanes') out.lanes = false;
    else if (a === '--no-rerun') out.rerun = false;
    else if (a === '--stale-ok') out.staleOk = true;
    else if (a === '--api') out.api = argv[++i];
    else if (!out.config) out.config = a;
    else throw new Error(`unknown argument ${a}`);
  }
  if (!out.config)
    throw new Error(
      'usage: node viewport-run.cjs <config.cjs> [--only a,b] [--frames bars,screen] [--sizes 375x667,...|all] [--landscape 390x844,...|all|none] [--no-shots] [--no-contact] [--no-warmup] [--static <built app dir>] [--reuse] [--fast] [--no-lanes] [--cases-at-once N] [--no-rerun] [--stale-ok] [--api live|record|replay]',
    );
  if ('api' in out && !['live', 'record', 'replay'].includes(out.api))
    throw new Error(`--api takes live, record or replay, not ${out.api}`);
  return out;
}

module.exports = { VIEWER, readSizes, parseArgs };
