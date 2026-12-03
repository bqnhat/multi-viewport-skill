const fs = require('fs');
const path = require('path');

const TARGET = path.join(__dirname, '..', 'viewport-viewer.js');

const partNames = () =>
  fs
    .readdirSync(__dirname)
    .filter((name) => name.endsWith('.js'))
    .sort();
const join = (names = partNames()) => names.map((name) => fs.readFileSync(path.join(__dirname, name), 'utf8')).join('');

if (require.main === module) {
  const names = partNames();
  fs.writeFileSync(TARGET, join(names));
  console.log(`wrote ${TARGET} from ${names.length} parts`);
}

module.exports = { join, partNames, TARGET };
