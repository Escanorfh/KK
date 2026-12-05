const fs = require('fs');
console.log(fs.readFileSync('D:\\work\\sarf\\apps\\web\\next.config.ts', 'utf8'));
console.log('--- scripts dir:', fs.readdirSync('D:\\work\\sarf\\scripts'));
