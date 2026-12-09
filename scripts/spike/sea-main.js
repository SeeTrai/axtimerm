// SPDX-License-Identifier: AGPL-3.0-only

// Entry point of the Phase 0 spike executable (P0.7). Not production code: Phase 8 replaces it.
// The executable's virtual file system holds the repository layout (server/src, web/dist,
// node_modules), so the real server runs unchanged. The SEA places this file at the root of that
// file system, so imports below are relative to the repository root, not to scripts/spike/.
//
//   axtimerm-spike                     start the server (same env vars as npm start)
//   axtimerm-spike ports               list serial ports with serialport
//   axtimerm-spike open <path> [baud]  open a serial port and print what it receives for 10 s
//   axtimerm-spike bench               node:sqlite speed check
//   axtimerm-spike clients <url> [n]   connect n socket.io clients (default 30) and hold them
const [command = 'serve', ...args] = process.argv.slice(2);
const startedAt = performance.now();

if (command === 'serve') {
  const { startServer, lanUrls } = await import('./server/src/index.js');
  const running = await startServer();
  const ms = (process.uptime() * 1000).toFixed(0);
  running.log.info(`[spike] ready ${ms} ms after process start`);
  for (const url of lanUrls(running.config.host, running.port)) running.log.info(`  ${url}`);
  const memory = () =>
    running.log.info(`[spike] rss ${(process.memoryUsage().rss / 2 ** 20).toFixed(1)} MB`);
  setInterval(memory, Number(process.env.AXTIME_SPIKE_RSS_EVERY_MS ?? 60_000)).unref();
  const stop = () => running.stop().then(() => process.exit(0));
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} else if (command === 'ports') {
  const { SerialPort } = await import('serialport');
  const ports = await SerialPort.list();
  console.log(ports.length ? ports : 'No serial ports found.');
  console.log(`(listed in ${(performance.now() - startedAt).toFixed(0)} ms)`);
} else if (command === 'open') {
  const { SerialPort } = await import('serialport');
  const [path, baud = '9600'] = args;
  const port = new SerialPort({ path, baudRate: Number(baud) });
  port.on('open', () => console.log(`Opened ${path} at ${baud} baud; listening for 10 s…`));
  port.on('data', (data) => console.log(JSON.stringify(data.toString('latin1'))));
  port.on('error', (err) => {
    console.error(`Serial error: ${err.message}`);
    process.exitCode = 1;
  });
  setTimeout(() => port.close(() => process.exit()), 10_000);
} else if (command === 'bench') {
  await import('./scripts/bench-sqlite.js');
} else if (command === 'clients') {
  const { io } = await import('socket.io-client');
  const [url = 'http://localhost:3000', count = '30'] = args;
  let hello = 0;
  for (let i = 0; i < Number(count); i++) {
    const socket = io(url, { transports: ['websocket'] });
    socket.on('system:hello', () => {
      hello++;
      if (hello === Number(count)) console.log(`${hello} clients connected; Ctrl+C to stop.`);
    });
  }
} else {
  console.error(`Unknown command ${command}. See scripts/spike/sea-main.js.`);
  process.exitCode = 2;
}
