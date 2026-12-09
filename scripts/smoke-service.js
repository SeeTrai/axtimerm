// SPDX-License-Identifier: AGPL-3.0-only

// Installs the built executable as a service on this machine, checks that it answers, that it
// comes back after being killed, and that uninstall stops it (phase-08 P8.3). It changes the
// machine (a systemd unit, a launchd agent or a scheduled task), so it is meant for CI runners
// and test machines: `node scripts/smoke-service.js dist/release/axtime-<ver>-<target>`.
// Linux runs the installer through sudo.

import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

const exe = path.resolve(process.argv[2] ?? '');
if (!process.argv[2]) {
  console.error('Usage: node scripts/smoke-service.js <executable>');
  process.exit(2);
}
const PORT = 5181;
const HEALTH = `http://127.0.0.1:${PORT}/api/v1/health`;
const linux = process.platform === 'linux';
const win = process.platform === 'win32';

/** @param {string} command */
function axtime(command) {
  const [cmd, args] = linux ? ['sudo', [exe, command]] : [exe, [command]];
  console.log(`$ ${linux ? 'sudo ' : ''}axtime ${command}`);
  console.log(execFileSync(cmd, args, { encoding: 'utf8' }).trim());
}

/** @param {string} cmd @param {string[]} args */
function sh(cmd, args) {
  return execFileSync(cmd, args, { encoding: 'utf8' }).trim();
}

async function health() {
  try {
    const res = await fetch(HEALTH, { signal: AbortSignal.timeout(2000) });
    return res.ok
      ? /** @type {{ version: string, build: unknown, uptimeSec: number }} */ (await res.json())
      : null;
  } catch {
    return null;
  }
}

/** @param {boolean} up @param {number} seconds */
async function waitFor(up, seconds) {
  const started = Date.now();
  while (Date.now() - started < seconds * 1000) {
    const h = await health();
    if (Boolean(h) === up) return { ms: Date.now() - started, h };
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`The service did not ${up ? 'answer' : 'stop'} within ${seconds} s`);
}

/**
 * Waits for a server that started after `since`: the killed one can't answer that, so this
 * works even when the restart is too quick for a poll to see the outage (the Windows task's
 * minute trigger can fire right away).
 * @param {number} since Epoch ms of the kill.
 * @param {number} seconds
 */
async function waitForReplacement(since, seconds) {
  while (Date.now() - since < seconds * 1000) {
    const h = await health();
    // uptimeSec is rounded down, so allow one second.
    if (h && h.uptimeSec * 1000 <= Date.now() - since + 1000) return { ms: Date.now() - since, h };
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No new server answered within ${seconds} s of the kill`);
}

function kill() {
  if (linux) sh('sudo', ['systemctl', 'kill', '--signal=SIGKILL', 'axtime']);
  else if (win) sh('taskkill', ['/F', '/IM', 'axtime.exe']);
  else sh('launchctl', ['kill', 'SIGKILL', `gui/${os.userInfo().uid}/me.axti.rm`]);
}

let failed = false;
try {
  axtime('install-service');
  const first = await waitFor(true, 60);
  console.log(`OK  answers after ${first.ms} ms: ${JSON.stringify(first.h)}`);
  if (!first.h?.build) throw new Error('health has no build: not the packaged executable');
  if (linux) {
    const groups = sh('id', ['-nG', 'axtime']);
    if (!groups.split(' ').includes('dialout')) throw new Error(`axtime groups: ${groups}`);
    console.log(`OK  axtime user groups: ${groups}`);
  }

  // Long enough that the first server's uptime can't be mistaken for a fresh one.
  await new Promise((r) => setTimeout(r, 3000));
  const killedAt = Date.now();
  kill();
  // systemd waits 5 s, launchd up to 10 s, the Windows task's every-minute trigger up to 60 s.
  const back = await waitForReplacement(killedAt, win ? 150 : 45);
  console.log(`OK  restarted ${back.ms} ms after being killed`);
} catch (err) {
  failed = true;
  console.error(`FAIL ${err instanceof Error ? err.message : err}`);
} finally {
  try {
    axtime('uninstall-service');
    await waitFor(false, 30);
    console.log('OK  stopped after uninstall');
  } catch (err) {
    failed = true;
    console.error(`FAIL uninstall: ${err instanceof Error ? err.message : err}`);
  }
}
process.exitCode = failed ? 1 : 0;
