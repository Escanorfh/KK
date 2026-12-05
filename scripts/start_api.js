const { exec } = require('child_process');
console.log('Starting API server...');
const result = exec('cd D:\\work\\sarf\\apps\\api && npx tsx --tsconfig tsconfig.dev.json src/server.ts', {
  cwd: '/d/work/sarf/apps/api',
  timeout: 30000,
  maxBuffer: 10 * 1024 * 1024
});

result.stdout.on('data', (data) => {
  process.stdout.write('[API] ' + data);
});

result.stderr.on('data', (data) => {
  process.stderr.write('[API ERR] ' + data);
});

result.on('close', (code) => {
  process.stdout.write('[API process exited with code: ' + code + ']');
});