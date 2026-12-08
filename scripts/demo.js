// SPDX-License-Identifier: GPL-3.0-only

// `npm run demo`: adds a demo club with a finished event (phase 6, P6.8) to the data folder from
// the usual config (AXTIME_DATA_DIR, default ./data). Same as `axtime demo` (server/src/cli).
import { addDemo } from '../server/src/cli/demo.js';
import { loadConfig } from '../server/src/config.js';

const { ok, message } = addDemo(loadConfig({ env: process.env, cwd: process.cwd() }).dataDir);
console.log(message);
process.exitCode = ok ? 0 : 1;
