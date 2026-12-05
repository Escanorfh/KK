const fs = require('fs');
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = dir + '/' + e.name;
    if (e.isDirectory()) { if (e.name === 'node_modules' || e.name === '.next' || e.name === '.git') continue; walk(p, out); }
    else if (/^(next|middleware)\.js$/.test(e.name) || /next\.config/.test(e.name)) out.push(p);
  }
  return out;
}
console.log(walk('D:\\work\\sarf\\apps\\web', []));
