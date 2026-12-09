// SPDX-License-Identifier: AGPL-3.0-only

// Builds the P0.7 spike executable for one platform. Not production tooling (Phase 8 owns that).
//
//   node scripts/spike/build-sea.js --target linux-arm64 --node /path/to/that/platform/node
//
// --node is the Node.js binary for the target platform (node.exe for Windows), the same version
// as the Node running this script. Run `npm run build` first. Output goes to dist/spike/.
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  createWriteStream,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import { zipFiles } from 'node:zlib';

const { values } = parseArgs({
  options: { target: { type: 'string' }, node: { type: 'string' } },
});
if (!values.target || !values.node) {
  console.error('Usage: node scripts/spike/build-sea.js --target <os-cpu> --node <node binary>');
  process.exit(2);
}
const [os, cpu] = values.target.split('-');
const root = path.resolve(import.meta.dirname, '../..');
const out = path.join(root, 'dist', 'spike');
const stage = path.join(out, `stage-${values.target}`);

rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
for (const dir of ['server/src', 'web/dist']) {
  cpSync(path.join(root, dir), path.join(stage, dir), { recursive: true });
}
cpSync(path.join(root, 'scripts/bench-sqlite.js'), path.join(stage, 'scripts/bench-sqlite.js'));
cpSync(path.join(root, 'scripts/spike/sea-main.js'), path.join(stage, 'scripts/spike/sea-main.js'));

// Production dependencies of the server, plus what the spike commands need, for the target OS.
const readJson = (/** @type {string} */ file) =>
  JSON.parse(readFileSync(path.join(root, file), 'utf8'));
const serverPkg = readJson('server/package.json');
const rootPkg = readJson('package.json');
writeFileSync(
  path.join(stage, 'package.json'),
  JSON.stringify({
    name: 'axtimerm-spike',
    version: rootPkg.version,
    private: true,
    type: 'module',
    dependencies: { ...serverPkg.dependencies, serialport: '13.0.0', 'socket.io-client': '4.8.4' },
  }),
);
const npmCli = process.env.npm_execpath;
const npmArgs = [
  'install',
  '--omit=dev',
  '--no-package-lock',
  '--no-audit',
  '--no-fund',
  `--os=${os === 'win' ? 'win32' : os}`,
  `--cpu=${cpu}`,
];
if (npmCli) execFileSync(process.execPath, [npmCli, ...npmArgs], { cwd: stage, stdio: 'inherit' });
else
  execFileSync('npm', npmArgs, {
    cwd: stage,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });

// Keep only this platform's serialport prebuilds.
const prebuilds = path.join(stage, 'node_modules/@serialport/bindings-cpp/prebuilds');
const keep = os === 'darwin' ? 'darwin-' : `${os === 'win' ? 'win32' : os}-${cpu}`;
for (const dir of readdirSync(prebuilds)) {
  if (!dir.startsWith(keep)) rmSync(path.join(prebuilds, dir), { recursive: true });
}

/** @type {[string, string][]} */
const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full);
    else files.push([full, path.relative(stage, full).split(path.sep).join('/')]);
  }
})(stage);
const archive = path.join(out, `assets-${values.target}.zip`);
await pipeline(zipFiles(files), createWriteStream(archive));

const exe = path.join(out, `axtimerm-spike-${values.target}${os === 'win' ? '.exe' : ''}`);
const config = path.join(out, `sea-${values.target}.json`);
writeFileSync(
  config,
  JSON.stringify({
    main: path.join(stage, 'scripts/spike/sea-main.js'),
    mainFormat: 'module',
    executable: path.resolve(values.node),
    output: exe,
    disableExperimentalSEAWarning: true,
    useVfs: true,
    vfsArchive: archive,
  }),
);
execFileSync(process.execPath, ['--build-sea', config], { stdio: 'inherit' });
console.log(
  `${exe}: ${(statSync(exe).size / 2 ** 20).toFixed(1)} MB (${files.length} files in the VFS)`,
);
