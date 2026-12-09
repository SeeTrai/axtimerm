// SPDX-License-Identifier: AGPL-3.0-only

// Runs the server (restarting on change) and the Vite dev server side by side, and stops both
// when either exits or on Ctrl+C. Kept dependency-free on purpose.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { loadConfig } from '../server/src/config.js';

/**
 * The address Vite's dev proxy forwards API and socket traffic to, from the server's own config
 * (axtime.config.json plus AXTIME_* variables), so a changed port works in dev too.
 * @param {{ host: string, port: number }} config
 * @returns {string | undefined} undefined when the port is picked at start-up (port 0).
 */
export function proxyTarget({ host, port }) {
  if (port === 0) return undefined;
  const wildcard = host === '0.0.0.0' || host === '::';
  const name = wildcard ? 'localhost' : host.includes(':') ? `[${host}]` : host;
  return `http://${name}:${port}`;
}

function main() {
  const webPackage = JSON.parse(
    readFileSync(new URL('../web/package.json', import.meta.url), 'utf8'),
  );

  /** @type {NodeJS.ProcessEnv} */
  const env = { ...process.env, AXTIME_DEV: '1' };
  try {
    const target = proxyTarget(loadConfig());
    if (target) env.AXTIME_DEV_PROXY_TARGET = target;
    else console.warn('[dev] port is 0, so the web dev server cannot proxy to the API server.');
  } catch {
    // The server reports a bad config itself when it starts, and that stops both.
  }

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
      env,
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
}

if (import.meta.main) main();
