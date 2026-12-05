const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');

// First, clean the .next directory
console.log('Cleaning .next...');
try { require('fs').rmSync('/d/work/sarf/apps/web/.next', { recursive: true, force: true }); } catch(e) {}

console.log('Building web...');
const build = spawn('npm', ['run', 'build'], { cwd: '/d/work/sarf/apps/web', stdio: 'pipe' });

let buildOutput = '';
build.stdout.on('data', (data) => { buildOutput += data; console.log('BUILD:', data.trim()); });
build.stderr.on('data', (data) => { console.error('BUILD ERR:', data.trim()); });

build.on('close', (code) => {
  if (code !== 0) {
    console.log('Build failed with code', code);
    return;
  }
  console.log('Build done, starting server...');
  
  // Start next.js server
  const server = spawn('npx', ['next', 'start', '-p', '3003'], { cwd: '/d/work/sarf/apps/web', stdio: 'pipe' });
  
  let serverOutput = '';
  server.stdout.on('data', (data) => { serverOutput += data; console.log('SERVER:', data.trim()); });
  server.stderr.on('data', (data) => { console.error('SERVER ERR:', data.trim()); });
  
  setTimeout(() => {
    console.log('Making request to http://localhost:3003/permits/new');
    const req = http.get('http://localhost:3003/permits/new', (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        console.log('Status code:', res.statusCode);
        console.log('Content-type:', res.headers['content-type']);
        console.log('Body length:', data.length);
        console.log('Body starts with:', data.substring(0, 300));
        server.kill();
      });
    });
    req.on('error', (e) => {
      console.log('Request error:', e.message);
      server.kill();
    });
  }, 5000);
});