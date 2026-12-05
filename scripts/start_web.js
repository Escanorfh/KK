const { exec } = require('child_process');
exec('cd D:\\work\\sarf\\apps\\web && npx next start -p 3001', { cwd: '/d/work/sarf/apps/web', timeout: 30000 }, (error, stdout, stderr) => {
  if (error) {
    console.error('Error:', error.message);
    return;
  }
  if (stderr) {
    console.error('Stderr:', stderr);
    return;
  }
  console.log('Stdout:', stdout.substring(0, 500));
});