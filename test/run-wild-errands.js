'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const electron = require('electron');

const cwd = path.resolve(__dirname, '..');
const outDir = path.join(cwd, 'qwen4-wild-errands');
const profileName = 'fieldwork-wild-errands-pip';
const extraArgs = process.argv.slice(2);
const detach = extraArgs.includes('--detach');

fs.mkdirSync(outDir, { recursive: true });

if (extraArgs.includes('--fresh')) {
  const dir = path.join(os.tmpdir(), profileName);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(path.join(outDir, 'wild-errands-report.json'), { force: true });
  fs.rmSync(path.join(outDir, 'trace.log'), { force: true });
  fs.rmSync(path.join(outDir, 'electron.log'), { force: true });
  fs.rmSync(path.join(outDir, 'exit.json'), { force: true });
}

const args = [
  '.',
  '--unit-wild-errands',
  `--errands-out=${outDir}`,
  `--wild-profile=${profileName}`,
  ...extraArgs.filter(a => a !== '--fresh' && a !== '--detach')
];

if (detach) {
  const logPath = path.join(outDir, 'electron.log');
  const outFd = fs.openSync(logPath, 'a');
  const child = spawn(electron, args, {
    cwd,
    detached: true,
    stdio: ['ignore', outFd, outFd],
    windowsHide: true
  });
  fs.writeFileSync(path.join(outDir, 'pid.txt'), String(child.pid), 'utf8');
  child.unref();
  console.log(`DETACHED_PID=${child.pid} LOG=${logPath}`);
  process.exit(0);
}

const child = spawn(electron, args, { cwd, stdio: 'inherit' });
child.on('exit', (code, sig) => {
  console.error(`WILD_ERRANDS_EXIT=${code} SIG=${sig || 'none'}`);
  process.exit(code ?? 1);
});
