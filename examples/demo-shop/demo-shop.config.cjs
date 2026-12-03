const path = require('path');

module.exports = {
  baseUrl: 'http://localhost:4611',
  staticDir: path.join(__dirname, 'app'),
  out: path.join(__dirname, 'out'),
  playwright: () => require(process.env.PLAYWRIGHT_MODULE || 'playwright'),
  contactTitle: 'Demo Shop — カート確認ダイアログ',
  sizes: [
    ['iPhone SE', 375, 667, 548, 667],
    ['iPhone 15', 390, 844, 664, 844],
    ['Pixel', 412, 915, 755, 915],
    ['iPhone Plus', 430, 932, 752, 932],
  ],
  frames: ['bars'],
  cases: [{ name: 'カート確認', path: '/', steps: [['click', '#open']] }],
  measure: () => {
    const buy = document.querySelector('.buy');
    if (!buy) return null;
    return { cut: Math.max(0, Math.round(buy.getBoundingClientRect().bottom - innerHeight)) };
  },
  problems: (row) => (row.measure?.cut > 0 ? `購入ボタンが ${row.measure.cut}px 切れる` : null),
};
