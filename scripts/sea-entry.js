// SPDX-License-Identifier: GPL-3.0-only

// Entry point of the single executable (phase-08 P8.1). scripts/build-sea.js copies it to the
// root of the executable's virtual file system, next to server/ and web/, so the import below is
// relative to that root, not to scripts/. It starts the server exactly as `npm start` does.
// @ts-nocheck: the path only resolves inside the executable.
const { main } = await import('./server/src/index.js');
await main();
