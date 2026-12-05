const { spawn } = require('child_process');
console.log('Starting Next.js server on port 3001...');
const serverProc = spawn('cmd', ['/c', 'cd D:\\work\\sarf\\apps\\web && npx next start -p 3001'], {
  cwd: '/d/work/sarf/apps/web',
  timeout: 30000,
  maxBuffer: 10 * 1024 * 1024,
  shell: true
});

let stdout = '';
let stderr = '';

serverProc.stdout.on('data', (data) => {
  stdout += data.toString();
  process.stdout.write(data);
});

serverProc.stderr.on('data', (data) => {
  stderr += data.toString();
  process.stderr.write(data);
});

serverProc.on('close', (code) => {
  console.log('Server process exited with code', code);
  if (stderr) console.error('Final stderr:', stderr);
});