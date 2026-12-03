const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { pickSizes, landscapeOf, sizeKey } = require('./viewport-sizes.cjs');

const source = fs.readFileSync(path.join(__dirname, 'viewport-viewer.js'), 'utf8');
const viewerSizes = Function(`return ${source.match(/const sizes = cfg\.sizes \?\? (\[[\s\S]*?\n {2}\]);/)[1]}`)();
const keys = (sizes) => sizes.map(sizeKey);

test('the viewer set has 12 upright sizes and no landscape row', () => {
  assert.equal(viewerSizes.length, 12);
  assert.ok(viewerSizes.every(([, W, H]) => H > W));
});

test('the grid opens with 5 of the 12 sizes: narrowest, shortest and widest phone, narrowest sm and md', () => {
  const gridDefault = JSON.parse(source.match(/const gridDefault = cfg\.gridSizes \?\? (\[[^\]]*\]);/)[1].replaceAll("'", '"'));
  assert.deepEqual(gridDefault, ['360x800', '375x667', '430x932', '768x1024', '1024x1366']);
  assert.ok(gridDefault.every((key) => keys(viewerSizes).includes(key)));
});

test('the default run keeps the 7 frames it had before', () => {
  const sizes = pickSizes({ viewerSizes });
  assert.deepEqual(keys(sizes), ['360x800', '375x667', '390x844', '412x915', '430x932', '820x1180', '844x390']);
  assert.deepEqual(sizes.at(-1), ['iPhone 12–16 landscape', 844, 390, 340, 390]);
});

test('landscape keeps bars of at most 50 px and uses the upright width as lvh', () => {
  assert.deepEqual(landscapeOf(['iPad 10 / Air', 820, 1180, 1110, 1156]), ['iPad 10 / Air landscape', 1180, 820, 770, 820]);
  assert.deepEqual(landscapeOf(['plain', 360, 640]), ['plain landscape', 640, 360, 360, 360]);
});

test('--sizes all runs every upright size plus the turned ones', () => {
  assert.equal(pickSizes({ viewerSizes, argSizes: ['all'] }).length, 13);
  assert.equal(pickSizes({ viewerSizes, argSizes: ['all'], argLandscape: [] }).length, 12);
  assert.equal(pickSizes({ viewerSizes, argSizes: ['all'], argLandscape: ['all'] }).length, 24);
});

test('--sizes names frames by their own size, landscape included', () => {
  assert.deepEqual(keys(pickSizes({ viewerSizes, argSizes: ['375x667', '844x390'] })), ['375x667', '844x390']);
  assert.deepEqual(keys(pickSizes({ viewerSizes, argSizes: ['1180x820'], argLandscape: ['820x1180'] })), ['1180x820']);
});

test('--landscape adds turned frames to the default run', () => {
  assert.deepEqual(keys(pickSizes({ viewerSizes, argLandscape: ['375x667', '820x1180'] })).slice(-2), ['667x375', '1180x820']);
  assert.equal(pickSizes({ viewerSizes, argLandscape: [] }).length, 6);
});

test('a config with its own sizes runs exactly those', () => {
  const configSizes = [
    ['a', 360, 640],
    ['b', 390, 844],
  ];
  assert.deepEqual(keys(pickSizes({ viewerSizes, configSizes })), ['360x640', '390x844']);
  assert.deepEqual(keys(pickSizes({ viewerSizes, configSizes, configLandscape: ['390x844'] })), ['360x640', '390x844', '844x390']);
  assert.deepEqual(keys(pickSizes({ viewerSizes, configSizes, argSizes: ['390x844'] })), ['390x844']);
});

test('an unknown size is an error, not an empty run', () => {
  assert.throws(() => pickSizes({ viewerSizes, argSizes: ['1x1'] }), /no size matches 1x1/);
});
