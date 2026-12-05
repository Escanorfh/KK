const { exec } = require('child_process');
exec('tasklist /FI "IMAGE NAME eq node.exe"', (error, stdout, stderr) => {
  console.log('=== node processes ===');
  console.log(stdout);
  if (error) console.error('error:', error.message);
  if (stderr) console.error('stderr:', stderr);
});
