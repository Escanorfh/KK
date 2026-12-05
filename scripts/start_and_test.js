const { exec } = require('child_process');
const http = require('http');

console.log('Starting Next.js server on port 3002...');
const serverProc = exec('npx next start -p 3002', { cwd: '/d/work/sarf/apps/web' }, (error, stdout, stderr) => {
  console.log('Server process finished');
  if (error) console.error('Error:', error.message);
  if (stderr) console.error('Stderr:', stderr);
});

setTimeout(() => {
  console.log('Making request to http://localhost:3002/permits/new');
  const req = http.get('http://localhost:3002/permits/new', (res) => {
    let data = '';
    res.on('data', chunk => data += chunk);
    res.on('end', () => {
      console.log('Status code:', res.statusCode);
      console.log('Headers:', JSON.stringify(res.headers));
      console.log('Body length:', data.length);
      console.log('Body preview:', data.substring(0, 500));
      serverProc.kill();
    });
  });
  req.on('error', (e) => {
    console.log('Request error:', e.message);
    serverProc.kill();
  });
}, 8000);
