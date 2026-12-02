const CORE_SIZES = ['360x800', '375x667', '390x844', '412x915', '430x932', '820x1180'];
const sizeKey = ([, W, H]) => `${W}x${H}`;
const landscapeOf = ([device, W, H, barsH = H]) => [`${device} landscape`, H, W, W - Math.min(50, H - barsH), W];

function pickSizes({ viewerSizes, configSizes, configLandscape, argSizes, argLandscape }) {
  const upright = configSizes ?? viewerSizes;
  const turned = argLandscape ?? configLandscape ?? (configSizes ? [] : ['390x844']);
  const rotated = upright.filter((size) => turned.includes('all') || turned.includes(sizeKey(size))).map(landscapeOf);
  const picked = argSizes ?? (configSizes ? ['all'] : [...CORE_SIZES, ...rotated.map(sizeKey)]);
  const sizes = [...upright, ...rotated].filter((size) => picked.includes('all') || picked.includes(sizeKey(size)));
  if (!sizes.length) throw new Error(`no size matches ${picked.join(',')}`);
  return sizes;
}

module.exports = { pickSizes, landscapeOf, sizeKey };
