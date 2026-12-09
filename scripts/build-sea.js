// SPDX-License-Identifier: AGPL-3.0-only

// Builds the AXti.me RM single executable for one platform (phase-08 P8.1, ADR 001 and 002).
//
//   npm run build && node scripts/build-sea.js [--target linux-arm64] [--node <node binary>]
//
// --target is <os>-<cpu> with os linux, darwin or win and cpu x64 or arm64; it defaults to the
// platform running the script. --node is that platform's Node.js binary (node.exe for Windows),
// the same version as the Node running this script (default: this Node). Build natively on each
// platform: native bindings don't cross-build reliably (ADR 001).
//
// The executable's virtual file system holds the normal repository layout (server/src, web/dist,
// the production node_modules for the target), so it runs exactly the files `npm start` runs.
// Output in dist/release/: axtime-<version>-<target>[.exe] and a .sha256 file beside it.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  createWriteStream,
  existsSync,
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
import { stageLock } from './lib/stage-lock.js';

const here = { os: { win32: 'win' }[process.platform] ?? process.platform, cpu: process.arch };
const { values } = parseArgs({
  options: {
    target: { type: 'string', default: `${here.os}-${here.cpu}` },
    node: { type: 'string', default: process.execPath },
    out: { type: 'string', default: 'dist/release' },
  },
});
const [os, cpu] = /** @type {string} */ (values.target).split('-');
if (!['linux', 'darwin', 'win'].includes(os) || !['x64', 'arm64'].includes(cpu)) {
  console.error(`Unknown target ${values.target}: use linux-x64, linux-arm64, darwin-arm64, …`);
  process.exit(2);
}
const root = path.resolve(import.meta.dirname, '..');
if (!existsSync(path.join(root, 'web/dist/index.html'))) {
  console.error('Build the web app first: npm run build');
  process.exit(2);
}
const out = path.resolve(root, /** @type {string} */ (values.out));
const stage = path.join(out, `stage-${values.target}`);
const readJson = (/** @type {string} */ file) =>
  JSON.parse(readFileSync(path.join(root, file), 'utf8'));
const rootPkg = readJson('package.json');
const serverPkg = readJson('server/package.json');

rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
for (const dir of ['server/src', 'web/dist']) {
  cpSync(path.join(root, dir), path.join(stage, dir), { recursive: true });
}
// The SEA puts its entry at the root of the virtual file system, next to server/ and web/.
cpSync(path.join(root, 'scripts/sea-entry.js'), path.join(stage, 'sea-entry.js'));

// version.js reads the version from the root package.json; build-info.json adds the commit.
// The root's overrides (security pins such as ws) apply to the staged app too.
writeFileSync(
  path.join(stage, 'package.json'),
  JSON.stringify({
    name: 'axtime',
    version: rootPkg.version,
    private: true,
    license: rootPkg.license,
    type: 'module',
    dependencies: serverPkg.dependencies,
    ...(rootPkg.overrides ? { overrides: rootPkg.overrides } : {}),
  }),
);
// Exactly the tree in the repository's lockfile (CI tested and license-checked it).
writeFileSync(
  path.join(stage, 'package-lock.json'),
  JSON.stringify(
    stageLock(readJson('package-lock.json'), {
      name: 'axtime',
      version: rootPkg.version,
      license: rootPkg.license,
      dependencies: serverPkg.dependencies,
      workspace: 'server',
    }),
  ),
);
writeFileSync(
  path.join(stage, 'build-info.json'),
  JSON.stringify({ commit: gitCommit(), target: values.target }),
);

// Production dependencies for the target OS and CPU, from the staged lockfile. Install scripts
// are skipped: serialport ships prebuilt bindings, and nothing may compile for the build machine
// instead of the target.
const npmArgs = [
  'ci',
  '--omit=dev',
  '--no-audit',
  '--no-fund',
  '--ignore-scripts',
  `--os=${os === 'win' ? 'win32' : os}`,
  `--cpu=${cpu}`,
];
const npmCli = process.env.npm_execpath;
if (npmCli) execFileSync(process.execPath, [npmCli, ...npmArgs], { cwd: stage, stdio: 'inherit' });
else
  execFileSync('npm', npmArgs, {
    cwd: stage,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });

// Keep only this platform's serialport prebuilds (ADR 002): the others are dead weight.
const prebuilds = path.join(stage, 'node_modules/@serialport/bindings-cpp/prebuilds');
const keep = os === 'darwin' ? 'darwin-' : `${os === 'win' ? 'win32' : os}-${cpu}`;
for (const dir of existsSync(prebuilds) ? readdirSync(prebuilds) : []) {
  if (!dir.startsWith(keep)) rmSync(path.join(prebuilds, dir), { recursive: true });
}

/** @type {[string, string][]} */
const files = [];
(function walk(/** @type {string} */ dir) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full);
    else files.push([full, path.relative(stage, full).split(path.sep).join('/')]);
  }
})(stage);
// zipFiles is new in Node 26 (as is --build-sea): loaded here so the checks above work on any Node.
const { zipFiles } = await import('node:zlib');
const archive = path.join(out, `vfs-${values.target}.zip`);
await pipeline(zipFiles(files), createWriteStream(archive));

// Linux: strip a copy of Node before the app goes in. That saves about 27 MB (ADR 001); stripping
// the finished executable instead drops the section that holds the app, and it crashes.
let base = path.resolve(/** @type {string} */ (values.node));
if (os === 'linux' && process.platform === 'linux') {
  const stripped = path.join(out, `node-${values.target}`);
  cpSync(base, stripped);
  execFileSync('strip', [stripped]);
  base = stripped;
}

const exe = path.join(
  out,
  `axtime-${rootPkg.version}-${values.target}${os === 'win' ? '.exe' : ''}`,
);
const config = path.join(out, `sea-${values.target}.json`);
writeFileSync(
  config,
  JSON.stringify({
    main: path.join(stage, 'sea-entry.js'),
    mainFormat: 'module',
    executable: base,
    output: exe,
    disableExperimentalSEAWarning: true,
    useVfs: true,
    vfsArchive: archive,
  }),
);
execFileSync(process.execPath, ['--build-sea', config], { stdio: 'inherit' });

// macOS needs a signature to run at all: ad hoc unless a Developer ID is set up (phase-08 open
// question 1).
if (os === 'darwin' && process.platform === 'darwin') {
  execFileSync('codesign', ['--sign', process.env.AXTIME_CODESIGN_IDENTITY || '-', '--force', exe]);
}

const sum = createHash('sha256').update(readFileSync(exe)).digest('hex');
writeFileSync(`${exe}.sha256`, `${sum}  ${path.basename(exe)}\n`);
rmSync(stage, { recursive: true, force: true });
rmSync(archive, { force: true });
rmSync(config, { force: true });
if (base !== path.resolve(/** @type {string} */ (values.node))) rmSync(base, { force: true });
console.log(
  `${path.relative(root, exe)}: ${(statSync(exe).size / 2 ** 20).toFixed(1)} MB, sha256 ${sum}`,
);

/** The commit being built, or 'unknown' outside a git checkout. */
function gitCommit() {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 12);
  try {
    return execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
    }).trim();
  } catch {
    return 'unknown';
  }
}
