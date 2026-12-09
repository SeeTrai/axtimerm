// SPDX-License-Identifier: AGPL-3.0-only

// Entry point of the single executable (phase-08 P8.1): the `axtime` command (server/src/cli.js).
// scripts/build-sea.js copies it to the root of the executable's virtual file system, next to
// server/ and web/, so the import below is relative to that root, not to scripts/.
const { runCli } = await import('./server/src/cli.js');
const code = await runCli(process.argv.slice(2), {
  env: process.env,
  cwd: process.cwd(),
  out: (text) => console.log(text),
  err: (text) => console.error(text),
});
if (code !== 0) process.exitCode = code;
