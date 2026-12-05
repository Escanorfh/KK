const fs = require('fs');
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = dir + '/' + e.name;
    if (e.isDirectory()) { if (e.name === 'node_modules' || e.name === '.next' || e.name === '.git') continue; walk(p, out); }
    else if (e.name === 'page.tsx' || e.name === 'page.ts') out.push(p);
  }
  return out;
}
console.log(walk('D:\\work\\sarf\\apps\\web\\app', []).filter(p => /permit/i.test(p)));
