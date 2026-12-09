// SPDX-License-Identifier: AGPL-3.0-only

// `npm run demo` adds the demo club, `npm run demo -- remove` removes it (phase 6, P6.8), in the
// data folder from the usual config (AXTIME_DATA_DIR, default ./data). Same as `axtime demo`.
import { addDemo, removeDemo } from '../server/src/cli/demo.js';
import { loadConfig } from '../server/src/config.js';

const dataDir = loadConfig({ env: process.env, cwd: process.cwd() }).dataDir;
const { ok, message } =
  process.argv[2] === 'remove' ? await removeDemo(dataDir) : await addDemo(dataDir);
console.log(message);
process.exitCode = ok ? 0 : 1;
