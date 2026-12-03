(async (cfg = {}) => {
  const label = cfg.label ?? location.origin;
  const sizes = cfg.sizes ?? [
    ['Android (Galaxy A/S)', 360, 800, 720, 776],
    ['iPhone SE 2/3', 375, 667, 548, 647],
    ['iPhone X / 13 mini', 375, 812, 635, 765],
    ['iPhone 12–16', 390, 844, 664, 797],
    ['iPhone 16 Pro', 402, 874, 690, 827],
    ['Pixel / large Android', 412, 915, 835, 891],
    ['iPhone XR / 11', 414, 896, 715, 849],
    ['iPhone Plus / Pro Max', 430, 932, 739, 873],
    ['iPhone 16 Pro Max', 440, 956, 760, 897],
    ['iPad mini', 768, 1024, 954, 1000],
    ['iPad 10 / Air', 820, 1180, 1110, 1156],
    ['iPad Pro 12.9', 1024, 1366, 1296, 1342],
  ];
  const frames = ['bars', 'screen'];
  const views = ['single', 'grid'];
  const zooms = ['fit', '50', '75', '100'];
  const zoomSteps = [25, 35, 50, 75, 100, 125, 150];
  const gridDefault = cfg.gridSizes ?? ['360x800', '375x667', '430x932', '768x1024', '1024x1366'];
  const dims = (index, frameMode, landscape = false) => {
    const [device, W, H, barsH = H, lvh = H] = sizes[index];
    if (!landscape) return { device, W, H: frameMode === 'screen' ? H : barsH, screenH: H, barsH, lvh, landscape };
    const turnedBarsH = W - Math.min(50, H - barsH);
    return { device, W: H, H: frameMode === 'screen' ? W : turnedBarsH, screenH: W, barsH: turnedBarsH, lvh: W, landscape };
  };
  const pages = cfg.pages ?? [{ name: 'Home', path: '/' }];
  const scenarios = cfg.scenarios ?? [];
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const R = Math.round;

