// SPDX-License-Identifier: AGPL-3.0-only

// Packs a built executable for a release (phase-08 P8.6): a folder `axtime-<version>-<target>`
// with the program (named `axtime` or `axtime.exe`), the license and a short "start here" file,
// as a .zip (Windows, macOS) or .tar.gz (Linux). Uses the system `tar`, which makes zips too on
// Windows and macOS (bsdtar).
//
//   node scripts/package-release.js dist/release/axtime-<version>-<target>[.exe] <target>

import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { releaseArchiveName } from '../server/src/domain/updates/releases.js';
import { SOURCE_URL } from '../server/src/project.js';

/**
 * @param {string} version
 * @param {string} target
 * @returns {{ folder: string, program: string, archive: string }}
 */
export function releaseNames(version, target) {
  const folder = `axtime-${version}-${target}`;
  const win = target.startsWith('win');
  return {
    folder,
    program: win ? 'axtime.exe' : 'axtime',
    archive: releaseArchiveName(version, target),
  };
}

/**
 * The "start here" text in each archive.
 * @param {string} version
 * @param {string} target
 */
export function startHere(version, target) {
  const win = target.startsWith('win');
  const run = win ? 'axtime.exe' : './axtime';
  const service = target.startsWith('linux')
    ? 'sudo ./axtime install-service'
    : win
      ? 'axtime.exe install-service   (from a Command Prompt opened with "Run as administrator")'
      : './axtime install-service';
  // Builds are not signed by Apple or Microsoft (no paid developer accounts, Chris 2026-12-08),
  // so the first start needs one extra click.
  const firstStart = target.startsWith('darwin')
    ? `
First start on a Mac: if macOS says it can't check the developer, open System Settings >
Privacy & Security and choose Open Anyway, or run once in this folder:
    xattr -d com.apple.quarantine axtime
`
    : win
      ? `
First start on Windows: if Windows says it protected your PC, choose More info, then Run anyway.
`
      : '';
  return `AXti.me RM ${version} (${target})
==========================================
${firstStart}
Start it:            ${run}
Then open:           http://localhost:5181 on this computer, and the address it prints
                     (or http://axtime.local:5181) on phones on the same Wi-Fi.
Start with the
computer:            ${service}
Check this computer: ${run} doctor
Everything else:     ${run} --help

Guides: ${SOURCE_URL}/tree/main/docs (quick start, event-day network,
timing hardware, backups, troubleshooting). AXti.me never needs the internet at an event.

License: AGPL-3.0-only (LICENSE in this folder). Source: ${SOURCE_URL}
`.replace(/\n/g, win ? '\r\n' : '\n');
}

if (import.meta.main) {
  const [exe, target] = process.argv.slice(2);
  if (!exe || !target) {
    console.error('Usage: node scripts/package-release.js <executable> <target>');
    process.exit(2);
  }
  const root = path.resolve(import.meta.dirname, '..');
  const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  const names = releaseNames(version, target);
  const out = path.dirname(path.resolve(exe));
  // Staged apart: on Linux the folder would have the executable's own name.
  const stage = path.join(out, `pack-${target}`);
  const dir = path.join(stage, names.folder);
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  copyFileSync(exe, path.join(dir, names.program));
  chmodSync(path.join(dir, names.program), 0o755);
  copyFileSync(path.join(root, 'LICENSE'), path.join(dir, 'LICENSE.txt'));
  writeFileSync(path.join(dir, 'START-HERE.txt'), startHere(version, target));
  const archive = path.join(out, names.archive);
  rmSync(archive, { force: true });
  const flags = names.archive.endsWith('.zip') ? ['-a', '-cf'] : ['-czf'];
  // Windows' own bsdtar makes zips; Git Bash's GNU tar, first on PATH in CI, can't.
  const tar =
    process.platform === 'win32'
      ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
      : 'tar';
  execFileSync(tar, [...flags, archive, '-C', stage, names.folder], { stdio: 'inherit' });
  rmSync(stage, { recursive: true });
  console.log(archive);
}
