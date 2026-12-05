const fs = require('fs');
const path = require('path');

// Read webpack runtime
const runtimePath = 'D:\\work\\sarf\\apps\\web\\.next\\server\\webpack-runtime.js';
const runtimeContent = fs.readFileSync(runtimePath, 'utf8');

// Read chunk 682
const chunk682Path = 'D:\\work\\sarf\\apps\\web\\.next\\server\\chunks\\682.js';
const chunk682Content = fs.readFileSync(chunk682Path, 'utf8');

// Check if runtime references chunk 682
console.log('=== Looking for chunk 682 references in webpack runtime ===');
const runtimeLines = runtimeContent.split('\n');
let foundRefs = 0;
runtimeLines.forEach((line, i) => {
  if (line.includes('682') || line.includes(chunk682Path)) {
    foundRefs++;
    console.log('Line ' + (i + 1) + ': ' + line.substring(0, 200));
  }
});

console.log('\n=== Total 682 references in runtime: ' + foundRefs);

// Check the actual export pattern in chunk 682
console.log('\n=== Chunk 682 first 20 lines ===');
const chunkLines = chunk682Content.split('\n');
chunkLines.slice(0, 20).forEach((l, i) => console.log((i + 1) + ': ' + l));
