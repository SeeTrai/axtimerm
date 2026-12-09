// SPDX-License-Identifier: AGPL-3.0-only

// Records what a timer sends into a `.axtcap` file (phase 5, P5.1 / P5.4), for real fixtures and
// for debugging. Nothing is parsed: every serial read is written as it arrived.
//   node scripts/capture-serial.js --list
//   node scripts/capture-serial.js <port> <device> [--splits N] [--notes "what you did"] [--out dir]
// <device> is jacircuits-chrono, jacircuits-normal or tlink-direct. Stop with Ctrl+C. Then write
// down what physically happened (each start, finish, reset, unplug) next to the file: that
// becomes its .truth.json (see server/test/fixtures/hardware/README.md).
import { parseArgs } from 'node:util';
import { DEVICES } from '../server/src/hardware/framing.js';
import { listPorts, openErrorHelp, openPort } from '../server/src/hardware/ports.js';
import { createRecorder } from '../server/src/hardware/recorder.js';

/** @param {string[]} argv */
export function parseCommand(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      list: { type: 'boolean' },
      splits: { type: 'string', default: '0' },
      notes: { type: 'string', default: '' },
      out: { type: 'string', default: 'captures' },
    },
  });
  if (values.list) return { list: true };
  const [port, device] = positionals;
  const splits = Number(values.splits);
  if (!port || !DEVICES.includes(/** @type {any} */ (device))) {
    throw new Error(
      `Usage: capture-serial.js <port> <${DEVICES.join(' | ')}> [--splits N] [--notes text] [--out dir]`,
    );
  }
  if (!Number.isInteger(splits) || splits < 0 || splits > 2)
    throw new Error('--splits is 0, 1 or 2');
  return { list: false, port, device, splits, notes: values.notes, out: values.out };
}

async function main() {
  const command = parseCommand(process.argv.slice(2));
  if (command.list) {
    const result = await listPorts();
    if ('error' in result) throw new Error(result.error);
    for (const p of result.ports)
      console.log(`${p.path}${p.manufacturer ? `  ${p.manufacturer}` : ''}`);
    if (result.ports.length === 0) console.log('No serial ports found.');
    return;
  }
  const recorder = createRecorder({
    dir: command.out,
    device: /** @type {any} */ (command.device),
    splits: command.splits,
    notes: command.notes,
    maxBytes: Number.POSITIVE_INFINITY,
    maxFiles: 0,
  });
  let port;
  try {
    port = await openPort(command.port);
  } catch (err) {
    throw new Error(openErrorHelp(command.port, err));
  }
  let chunks = 0;
  port.on('data', (/** @type {Uint8Array} */ chunk) => {
    recorder.write(chunk);
    chunks++;
    process.stdout.write(`\r${chunks} reads recorded`);
  });
  port.on('close', () => {
    console.log(`\nPort closed. Saved ${recorder.file}`);
    process.exit(0);
  });
  console.log(`Recording ${command.port} (${command.device}) to ${recorder.file}. Ctrl+C to stop.`);
  process.once('SIGINT', async () => {
    await port.close();
    console.log(`\nSaved ${recorder.file}`);
    process.exit(0);
  });
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
