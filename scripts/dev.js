// SPDX-License-Identifier: GPL-3.0-only

// Runs the server (restarting on change) and the Vite dev server side by side, and stops both
// when either exits or on Ctrl+C. Kept dependency-free on purpose.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const webPackage = JSON.parse(
  readFileSync(new URL('../web/package.json', import.meta.url), 'utf8'),
);

/** @type {{ name: string, command: string, args: string[] }[]} */
const tasks = [
  {
    name: 'server',
    command: process.execPath,
    args: ['--watch-path=server/src', 'server/src/index.js'],
  },
];
if (webPackage.scripts?.dev) {
  tasks.push({ name: 'web', command: 'npm', args: ['run', 'dev', '--workspace', 'web'] });
}

/** @type {import('node:child_process').ChildProcess[]} */
const children = [];
let stopping = false;

function stopAll(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode === null) child.kill('SIGTERM');
  }
  process.exitCode = code;
}

for (const task of tasks) {
  // npm is a .cmd file on Windows, which only starts through a shell.
  const child = spawn(task.command, task.args, {
    stdio: 'inherit',
    shell: task.command === 'npm' && process.platform === 'win32',
    env: { ...process.env, AXTIME_DEV: '1' },
  });
  child.on('exit', (code) => {
    if (!stopping) {
      console.log(`[dev] ${task.name} exited with code ${code}; stopping the others.`);
      stopAll(code ?? 1);
    }
  });
  children.push(child);
}

process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));
