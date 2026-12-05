const fs = require('fs');
const c = fs.readFileSync('D:\\work\\sarf\\apps\\web\\.next\\server\\webpack-runtime.js', 'utf8');
const lines = c.split('\n');
let found = '';
lines.forEach((l, i) => {
  if (l.includes('682')) {
    found += '\n' + (i + 1) + ': ' + l;
  }
});
if (found) {
  console.log(found);
} else {
  console.log('no 682 references');
}
