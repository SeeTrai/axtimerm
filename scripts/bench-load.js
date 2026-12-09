// SPDX-License-Identifier: AGPL-3.0-only

// Race-day load test, the client half: how the server copes with timing runs while the event-day
// screens and the participants' phones are connected. It talks to a server started by
// scripts/bench-load-server.js, either on another machine over real Wi-Fi (--bench) or, without
// --bench, on this machine (it starts the server itself, in its own process). It plays the day:
//
//   - the Car Queuer keeps a few cars queued (POST /queue),
//   - the Time Keeper sends a finish every few seconds (POST /finish), which rescores the event,
//   - a Cone Counter calls cones on some of those runs a moment later (PUT /runs/:id/cones),
//   - every worker screen holds its live streams (queue, runs, chrono, results),
//   - spectators' phones hold the public runs and results streams, open results pages over HTTP
//     now and then, and drop off the Wi-Fi and come back (each return gets a fresh snapshot).
//
// Latency is measured on this machine's clock only, from sending a finish or cone call to each
// simulated phone receiving the update, so the two machines' clocks don't have to agree. It also
// reports HTTP response times, the server's CPU, memory and event loop delay (from the bench
// server's control service), and dropped or late updates, then checks them against the targets
// below and exits with 1 when one is missed.
//
//   node scripts/bench-load.js                                   # local: server on this machine
//   node scripts/bench-load.js --bench "http://192.168.1.10:5191/?key=…"   # remote (see output
//                                                                # of bench-load-server.js)
//   node scripts/bench-load.js --help
// How-to for a laptop against a Pi on a router: conversion/00-master-plan.md §8.

import { fork } from 'node:child_process';
import { once } from 'node:events';
import { arch, cpus, platform, totalmem } from 'node:os';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { parseArgs } from 'node:util';

/** A plausible raw time that differs from run to run (the bench server fills with the same). @param {number} i */
const rawMsFor = (i) => 40_000 + ((i * 7919) % 15_000);

const HELP = `Usage: node scripts/bench-load.js [options]

  --bench URL          the control URL bench-load-server.js prints (omit to run locally)
  --drivers N          local mode: drivers in the event (default 300)
  --runs N             local mode: runs already on the board (default 3000)
  --duration S         seconds of race-day play after warm-up (default 180)
  --finish-every S     seconds between finishes (default 3; a real day is about 15-40)
  --queue N            cars the Car Queuer keeps queued (default 3)
  --on-course N        cars on course at once, each started by the Time Keeper (default 3)
  --cone-rate R        share of runs that get a cone call after the finish (default 0.3)
  --time-keepers N     Time Keeper screens (default 2; the first one sends the finishes)
  --cone-counters N    Cone Counter screens (default 2)
  --car-queuers N      Car Queuer screens (default 1)
  --spectators N       phones on the results pages (default 50, a 300-driver club's busiest
                       hour; 150 is a stress run)
  --view-every S       average seconds between one phone's HTTP page views (default 20)
  --reconnect-every S  average seconds between one phone's Wi-Fi drop-outs (default 300; 0 = never)
  --late-ms MS         an update slower than this counts as late (default 1000)
  --via manual|timer   how starts and finishes arrive (default manual): manual = the Time
                       Keeper's / Manual Timer's POST /start and /finish; timer = a simulated
                       JaCircuits Chrono timer's bytes through the hardware manager, as on race day
  --json               also print the full report as JSON
  --help`;

// Pass targets, for a phone on the event Wi-Fi. The server's own share of a finish is budgeted
// at 50 ms on a Pi (scripts/bench-timing.js); on top come the HTTP request, the send to every
// socket and a Wi-Fi hop each way, which on a club's router is a few ms usually and tens of ms
// at times. Standings that change within a quarter of a second feel instant to someone
// watching; the p99 and the late share catch stalls (a slow SD card flush, a blocked event
// loop) that would make a phone lag behind the announcer. Peak RSS keeps well clear of a 2 GB
// Pi 4 that also runs the OS and a browser for the Time Keeper.
const TARGETS = {
  finishToPhoneP50Ms: 100,
  finishToPhoneP95Ms: 250,
  finishToPhoneP99Ms: 500,
  httpP95Ms: 200,
  serverCpuAvgPct: 50,
  serverRssPeakMb: 400,
  eventLoopP99Ms: 100,
  droppedUpdates: 0,
  missedUpdates: 0,
  lateShare: 0.001,
};

/** How long to wait for an update before calling it missed. */
const MISS_AFTER_MS = 10_000;

await main();

// ---------------------------------------------------------------------------------------------
// The load: worker screens, phones, and the measurements.

async function main() {
  const { values } = parseArgs({
    options: {
      bench: { type: 'string' },
      drivers: { type: 'string', default: '300' },
      runs: { type: 'string', default: '3000' },
      duration: { type: 'string', default: '180' },
      'finish-every': { type: 'string', default: '3' },
      queue: { type: 'string', default: '3' },
      'on-course': { type: 'string', default: '3' },
      'cone-rate': { type: 'string', default: '0.3' },
      'time-keepers': { type: 'string', default: '2' },
      'cone-counters': { type: 'string', default: '2' },
      'car-queuers': { type: 'string', default: '1' },
      spectators: { type: 'string', default: '50' },
      'view-every': { type: 'string', default: '20' },
      'reconnect-every': { type: 'string', default: '300' },
      'late-ms': { type: 'string', default: '1000' },
      via: { type: 'string', default: 'manual' },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help) {
    console.log(HELP);
    return;
  }
  const num = (/** @type {string} */ name, /** @type {number} */ min) => {
    const n = Number(/** @type {any} */ (values)[name]);
    if (!Number.isFinite(n) || n < min) {
      console.error(`--${name} must be a number of at least ${min}`);
      process.exit(2);
    }
    return n;
  };
  const opts = {
    drivers: num('drivers', 1),
    runs: num('runs', 0),
    durationS: num('duration', 1),
    finishEveryS: num('finish-every', 0.1),
    queue: num('queue', 1),
    onCourse: num('on-course', 1),
    coneRate: Math.min(1, num('cone-rate', 0)),
    timeKeepers: num('time-keepers', 1),
    coneCounters: num('cone-counters', 1),
    carQueuers: num('car-queuers', 1),
    spectators: num('spectators', 0),
    viewEveryS: num('view-every', 1),
    reconnectEveryS: num('reconnect-every', 0),
    lateMs: num('late-ms', 1),
    via: values.via,
  };
  if (opts.via !== 'manual' && opts.via !== 'timer') {
    console.error('--via must be manual or timer');
    process.exit(2);
  }

  const { io } = await import('socket.io-client');

  // Find the bench server, or start one here.
  /** @type {import('node:child_process').ChildProcess | null} */
  let child = null;
  let stopping = false;
  /** @type {URL} */
  let control;
  if (values.bench) {
    try {
      control = new URL(values.bench);
    } catch {
      console.error('--bench must be the URL bench-load-server.js printed');
      process.exit(2);
    }
  } else {
    process.stdout.write(
      `Starting a local bench server: ${opts.runs} runs for ${opts.drivers} drivers…`,
    );
    const started = fork(new URL('./bench-load-server.js', import.meta.url), [
      '--drivers',
      String(opts.drivers),
      '--runs',
      String(opts.runs),
      '--port',
      '0',
      '--host',
      '127.0.0.1',
    ]);
    child = started;
    started.on('exit', (code) => {
      if (!stopping) {
        console.error(`\nThe bench server stopped unexpectedly (exit ${code}).`);
        process.exit(1);
      }
    });
    /** @type {{ controlPort: number, key: string }} */
    const ready = await new Promise((resolve) => {
      started.on('message', (/** @type {any} */ m) => {
        if (m.type === 'progress') process.stdout.write(` ${m.runs}`);
        if (m.type === 'ready') resolve(m);
      });
    });
    process.stdout.write(' done\n');
    control = new URL(`http://127.0.0.1:${ready.controlPort}/?key=${ready.key}`);
  }
  const key = control.searchParams.get('key') ?? '';
  /** @param {string} pathname @param {Record<string, string>} [query] */
  const controlGet = async (pathname, query = {}) => {
    const url = new URL(pathname, control.origin);
    url.search = new URLSearchParams({ key, ...query }).toString();
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url.pathname} → ${res.status} ${await res.text()}`);
    return /** @type {any} */ (await res.json());
  };
  /** @type {{ port: number, eventId: number, pin: string, roles: Record<string, string>, drivers: { id: number, carNumber: string }[], nextRun: number, machine: string, node: string, synchronous?: string }} */
  let ready;
  try {
    ready = await controlGet('/info');
  } catch (err) {
    console.error(
      `Cannot reach the bench server at ${control.origin}: ${/** @type {Error} */ (err).message}`,
    );
    process.exit(1);
  }
  const serverUrl = new URL(control.origin);
  serverUrl.port = String(ready.port);
  const base = serverUrl.origin;
  const { eventId } = ready;
  const ROLES = ready.roles;
  console.log(
    `Server: ${ready.machine} · Node ${ready.node} at ${base}` +
      (ready.synchronous === 'normal' ? ' (saves flushed lightly: synchronous = NORMAL)' : ''),
  );
  console.log(
    `Client: ${platform()} ${arch()} ${cpus()[0]?.model ?? ''} ×${cpus().length}, ` +
      `${Math.round(totalmem() / 1048576)} MB · Node ${process.versions.node}`,
  );
  let measuring = false;

  // --- HTTP with timing -----------------------------------------------------------------------
  /** @type {Map<string, number[]>} */
  const httpTimes = new Map();
  /** @type {Map<string, number>} */
  const httpErrors = new Map();
  /**
   * @param {string} label Route name in the report.
   * @param {string} method
   * @param {string} url Path under /api/v1, or a full path starting with //.
   * @param {{ cookie?: string | null, body?: unknown }} [o]
   */
  async function http(label, method, url, { cookie, body } = {}) {
    /** @type {Record<string, string>} */
    const headers = {};
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const started = performance.now();
    let res;
    try {
      res = await fetch(url.startsWith('//') ? `${base}${url.slice(1)}` : `${base}/api/v1${url}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      if (measuring) {
        const list = httpTimes.get(label) ?? [];
        list.push(performance.now() - started);
        httpTimes.set(label, list);
      }
      if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${text.slice(0, 200)}`);
      return {
        res,
        body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text,
      };
    } catch (err) {
      if (measuring) httpErrors.set(label, (httpErrors.get(label) ?? 0) + 1);
      throw err;
    }
  }

  /** Log in as an event-day role with the PIN; returns the session cookie. @param {string} role */
  async function login(role) {
    const { res } = await http('worker-login', 'POST', `/events/${eventId}/worker-login`, {
      body: { role, pin: ready.pin },
    });
    return /** @type {string} */ (res.headers.get('set-cookie')).split(';')[0];
  }

  /** Stop the bench server this script started (local mode only). */
  async function stopLocal() {
    stopping = true;
    if (!child) return;
    child.send({ type: 'stop' });
    await once(child, 'exit');
  }

  // --- Measured operations --------------------------------------------------------------------
  // Each finish or cone call is an "op". Every connected client that holds the right stream when
  // the op is sent should see it; we record when each one does.

  /**
   * @typedef {object} Op
   * @property {'finish' | 'cones'} kind
   * @property {number} runId
   * @property {number} participantId
   * @property {number} t0
   * @property {(item: any) => boolean} matches A runs:upsert item that shows this op.
   * @property {Set<Client>} expectRuns Clients holding the runs stream at t0.
   * @property {Set<Client>} expectResults Clients holding the results stream at t0 (finishes).
   * @property {Set<Client>} seenRuns
   * @property {Set<Client>} seenResults
   * @property {Set<Client>} excused Lost the connection before the update came.
   * @property {number} [httpMs] How long the server took to answer the request.
   * @property {number[]} phoneMs This op's latencies at phones (standings for a finish, run list
   *   for a cone call), to tell one slow finish from slowness spread over all of them.
   */
  /** @type {Map<number, Op[]>} */
  const openByRun = new Map();
  /** @type {Map<number, Op[]>} */
  const openByParticipant = new Map();
  /** @type {Op[]} */
  const allOps = [];
  /** Ops still waiting for updates. @type {Set<Op>} */
  const openOps = new Set();
  /** Latencies in ms by measure and client group. @type {Record<string, number[]>} */
  const latency = {};
  const record = (/** @type {string} */ key, /** @type {number} */ ms) => {
    const list = latency[key] ?? [];
    list.push(ms);
    latency[key] = list;
  };

  /** @param {Omit<Op, 'expectRuns' | 'expectResults' | 'seenRuns' | 'seenResults' | 'excused'>} o */
  function openOp(o) {
    /** @type {Op} */
    const op = {
      ...o,
      expectRuns: new Set(clients.filter((c) => c.holds.has('runs'))),
      expectResults: new Set(
        o.kind === 'finish' ? clients.filter((c) => c.holds.has('results')) : [],
      ),
      seenRuns: new Set(),
      seenResults: new Set(),
      excused: new Set(),
      phoneMs: [],
    };
    allOps.push(op);
    openOps.add(op);
    for (const [map, key] of /** @type {const} */ ([
      [openByRun, op.runId],
      [openByParticipant, op.participantId],
    ])) {
      const list = map.get(key) ?? [];
      list.push(op);
      map.set(key, list);
    }
    setTimeout(() => {
      openOps.delete(op);
      for (const [map, key] of /** @type {const} */ ([
        [openByRun, op.runId],
        [openByParticipant, op.participantId],
      ])) {
        const list = (map.get(key) ?? []).filter((x) => x !== op);
        if (list.length) map.set(key, list);
        else map.delete(key);
      }
    }, MISS_AFTER_MS).unref();
    return op;
  }

  // --- Socket clients -------------------------------------------------------------------------
  /** @type {Record<string, string[]>} */
  const STREAM_MESSAGES = {
    queue: ['queue:update'],
    runs: ['runs:upsert', 'runs:remove'],
    results: ['results:update'],
    chrono: ['chrono:state'],
  };
  const INIT = {
    queue: 'queue:init',
    runs: 'runs:init',
    results: 'results:init',
    chrono: 'chrono:state',
  };
  const counters = {
    gaps: 0,
    resyncs: 0,
    snapshots: 0,
    reconnects: 0,
    joinErrors: 0,
    connectErrors: 0,
    standingsWithoutDriver: 0,
    /** Times the Time Keeper started over from the server after a failed start or finish. */
    resyncsAfterFailure: 0,
  };
  /** @type {number[]} */
  const joinTimes = [];

  /**
   * @typedef {object} Client
   * @property {string} name
   * @property {'staff' | 'phone'} group
   * @property {import('socket.io-client').Socket} socket
   * @property {Set<string>} holds Streams joined and up to date.
   * @property {Map<string, number>} seq
   * @property {string | null} cookie
   * @property {{ id: number }[]} queue The queue as this screen last saw it.
   * @property {Set<Op>} awaitingStandings Finishes whose run arrived, standings not yet.
   */
  /** @type {Client[]} */
  const clients = [];

  /**
   * @param {string} name
   * @param {'staff' | 'phone'} group
   * @param {string[]} streams
   * @param {string | null} cookie
   * @returns {Promise<Client>}
   */
  function connect(name, group, streams, cookie) {
    const socket = io(base, {
      transports: ['websocket'],
      forceNew: true,
      reconnectionDelay: 500,
      extraHeaders: cookie ? { cookie } : {},
    });
    /** @type {Client} */
    const client = {
      name,
      group,
      socket,
      holds: new Set(),
      seq: new Map(),
      cookie,
      queue: /** @type {{ id: number, participantId: number }[]} */ ([]),
      awaitingStandings: new Set(),
    };
    for (const event of ['queue:init', 'queue:update']) {
      socket.on(event, (/** @type {any} */ m) => {
        client.queue = m.items;
      });
    }
    clients.push(client);

    /** @param {string} stream */
    const join = (stream) => {
      const started = performance.now();
      const seq = client.seq.get(stream);
      let initWaiting = true;
      socket.emit('stream:join', { eventId, stream, seq }, (/** @type {any} */ ack) => {
        if (!ack?.ok) {
          counters.joinErrors++;
          return;
        }
        client.seq.set(stream, ack.seq);
        if (ack.upToDate) {
          initWaiting = false;
          client.holds.add(stream);
          if (measuring) joinTimes.push(performance.now() - started);
        }
      });
      socket.once(INIT[/** @type {keyof typeof INIT} */ (stream)], (/** @type {any} */ m) => {
        if (!initWaiting) return;
        client.seq.set(stream, m.seq);
        client.holds.add(stream);
        if (measuring) {
          counters.snapshots++;
          joinTimes.push(performance.now() - started);
        }
      });
    };

    for (const stream of streams) {
      for (const name of STREAM_MESSAGES[stream]) {
        socket.on(name, (/** @type {any} */ m) => {
          const at = performance.now();
          if (!client.holds.has(stream)) return;
          const last = client.seq.get(stream) ?? 0;
          if (m.seq === last) return; // chrono:state doubles as the init message
          if (m.seq !== last + 1) {
            // The web app resyncs on a gap; so do we, and count it as dropped.
            if (measuring) {
              counters.gaps++;
              counters.resyncs++;
            }
            client.holds.delete(stream);
            join(stream);
            return;
          }
          client.seq.set(stream, m.seq);
          if (name === 'runs:upsert') {
            for (const item of m.items) {
              for (const op of openByRun.get(item.id) ?? []) {
                if (
                  op.expectRuns.has(client) &&
                  !op.excused.has(client) &&
                  !op.seenRuns.has(client) &&
                  op.matches(item)
                ) {
                  op.seenRuns.add(client);
                  record(`${op.kind}:runs:${group}`, at - op.t0);
                  if (op.kind === 'finish' && op.expectResults.has(client)) {
                    client.awaitingStandings.add(op);
                  }
                  if (op.kind === 'cones' && group === 'phone') op.phoneMs.push(at - op.t0);
                }
              }
            }
          } else if (name === 'results:update') {
            // The server sends a change's standings right after its run (same publish, same
            // connection), so the first standings message after a finish's run belongs to that
            // finish and must include its driver.
            for (const op of client.awaitingStandings) {
              // A finish past its 10 s wait is already counted as missed; a later message
              // mustn't count for it.
              if (openOps.has(op) && !op.excused.has(client)) {
                if (m.items.some((/** @type {any} */ item) => item.id === op.participantId)) {
                  op.seenResults.add(client);
                  record(`${op.kind}:results:${group}`, at - op.t0);
                  if (group === 'phone') op.phoneMs.push(at - op.t0);
                } else if (measuring) {
                  counters.standingsWithoutDriver++;
                }
              }
            }
            client.awaitingStandings.clear();
          }
        });
      }
    }
    socket.on('connect', () => {
      for (const stream of streams) join(stream);
    });
    socket.on('disconnect', () => {
      client.holds.clear();
      client.awaitingStandings.clear();
      // Updates it was still waiting for don't count against the server; after reconnecting it
      // gets them in the snapshot instead. The bench's own disconnect at the end excuses nothing.
      if (stopping) return;
      for (const op of openOps) op.excused.add(client);
    });
    socket.on('connect_error', () => {
      if (measuring) counters.connectErrors++;
    });
    // Ready once every stream is joined; give up rather than hang if the server never answers.
    return new Promise((resolve, reject) => {
      const giveUp = setTimeout(() => {
        clearInterval(check);
        socket.disconnect();
        reject(new Error(`${name} could not connect and join ${streams.join(', ')} within 15 s`));
      }, 15_000);
      const check = setInterval(() => {
        if (streams.every((s) => client.holds.has(s))) {
          clearInterval(check);
          clearTimeout(giveUp);
          resolve(client);
        }
      }, 20);
    });
  }

  // --- Bring everyone in ----------------------------------------------------------------------
  process.stdout.write('Logging in the worker screens and connecting phones…');
  /** @type {Client[]} */
  const timeKeepers = [];
  /** @type {Client[]} */
  const coneCounters = [];
  /** @type {Client[]} */
  const carQueuers = [];
  /** @type {Client[]} */
  const phones = [];
  try {
    for (let i = 0; i < opts.timeKeepers; i++) {
      const cookie = await login(ROLES.timeKeeper);
      timeKeepers.push(
        await connect(`tk${i}`, 'staff', ['queue', 'runs', 'chrono', 'results'], cookie),
      );
    }
    for (let i = 0; i < opts.coneCounters; i++) {
      const cookie = await login(ROLES.coneCounter);
      coneCounters.push(await connect(`cc${i}`, 'staff', ['queue', 'runs'], cookie));
    }
    for (let i = 0; i < opts.carQueuers; i++) {
      const cookie = await login(ROLES.carQueuer);
      carQueuers.push(await connect(`cq${i}`, 'staff', ['queue'], cookie));
    }
    for (let i = 0; i < opts.spectators; i += 25) {
      const batch = [];
      for (let j = i; j < Math.min(i + 25, opts.spectators); j++) {
        batch.push(connect(`phone${j}`, 'phone', ['runs', 'results'], null));
      }
      phones.push(...(await Promise.all(batch)));
    }
  } catch (err) {
    console.error(`\nCould not bring the screens in: ${/** @type {Error} */ (err).message}`);
    for (const c of clients) c.socket.disconnect();
    await stopLocal();
    process.exit(1);
  }
  process.stdout.write(' done\n');
  // Page views fetch the app's HTML too when the server has a web build.
  const hasWeb = await fetch(base).then(
    (res) => res.ok && (res.headers.get('content-type') ?? '').includes('html'),
    () => false,
  );

  // --- Play the day ---------------------------------------------------------------------------
  console.log(
    `Race day: a finish every ${opts.finishEveryS} s for ${opts.durationS} s, ` +
      `${opts.timeKeepers} Time Keeper / ${opts.coneCounters} Cone Counter / ` +
      `${opts.carQueuers} Car Queuer screens, ${opts.spectators} phones` +
      (hasWeb ? '' : ' (no web build: page views skip the HTML)'),
  );
  /** @type {Set<NodeJS.Timeout>} */
  const timers = new Set();
  let draining = false;
  /** @param {() => unknown} fn @param {number} ms */
  const later = (fn, ms) => {
    const t = setTimeout(() => {
      timers.delete(t);
      if (!stopping && !draining) fn();
    }, ms);
    timers.add(t);
  };
  // finishSkipped: a beat found no car queued, so the server got less load than asked for.
  const failures = { start: 0, finish: 0, finishSkipped: 0, cones: 0, queue: 0, pageView: 0 };
  let carIndex = ready.nextRun;
  let queuerTurn = 0;
  let coneTurn = 0;
  /** @type {{ runId: number, participantId: number }[]} */
  const queued = [];

  async function queueOne() {
    const queuer = carQueuers[queuerTurn++ % carQueuers.length];
    const driver = ready.drivers[carIndex++ % ready.drivers.length];
    const { body } = await http('POST /queue', 'POST', `/events/${eventId}/queue`, {
      cookie: queuer.cookie,
      body: { participantId: driver.id },
    });
    queued.push({ runId: body.runId, participantId: driver.id });
  }
  try {
    // Cars an earlier client run left on course or queued would take this run's finishes.
    await http('POST /clear-course', 'POST', `/events/${eventId}/clear-course`, {
      cookie: timeKeepers[0].cookie,
      body: {},
    });
    for (const item of carQueuers[0].queue) {
      await http('DELETE /runs/:id/queue', 'DELETE', `/runs/${item.id}/queue`, {
        cookie: carQueuers[0].cookie,
        body: {},
      });
    }
    while (queued.length < opts.queue) await queueOne();
  } catch (err) {
    console.error(`\nCould not queue cars: ${/** @type {Error} */ (err).message}`);
    await stopLocal();
    process.exit(1);
  }
  // The first timing write loads the event into the server's memory; let that and the logins
  // fall outside the measured window. The last resource sample before the test, on the server's
  // clock, marks where it starts.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const before = await controlGet('/stats');
  const statsSince = String((before.samples.at(-1)?.at ?? 0) + 1);
  measuring = true;
  const genLoop = monitorEventLoopDelay({ resolution: 10 });
  genLoop.enable();
  const startedAt = performance.now();
  const endAt = startedAt + opts.durationS * 1000;

  // One request at a time each for the Car Queuer and the Time Keeper, as at a real event: the
  // local queue stays in the server's order, and a finish never overtakes the one before it.
  // A slow server shows up as a backlog in the HTTP times rather than as fewer finishes.
  let queueChain = Promise.resolve();
  const topUp = () => {
    queueChain = queueChain.then(() => queueOne().catch(() => failures.queue++));
  };
  let finishChain = Promise.resolve();
  let finishIndex = 0;
  let needResync = false;
  /** Started and not yet finished, oldest first: the server pairs a finish with the oldest start. */
  /** @type {{ runId: number, participantId: number }[]} */
  const onCourse = [];
  // Each car spends --on-course beats on course. At a real day's pace that is a real lap, so the
  // server times it from the start, like a timer would; at a stress pace it would be a few
  // seconds, so the Time Keeper sends a plausible time instead.
  const lapS = opts.onCourse * opts.finishEveryS;
  const serverTimed = lapS >= 30;
  console.log(
    `${opts.onCourse} cars on course, about ${Math.round(lapS)} s each: ` +
      (opts.via === 'timer' ? 'starts and finishes from the simulated timer; ' : '') +
      (serverTimed
        ? `times measured by the ${opts.via === 'timer' ? 'timer' : 'server'} from each start.`
        : 'faster than real laps, so the Time Keeper sends 40–55 s times (the on-course clocks ' +
          'run short of them). Use --finish-every 20 for race-day laps.'),
  );

  /**
   * `--via timer`: the bench server's simulated timer sends a start or finish frame through the
   * hardware manager. Timed like an HTTP route: the control request returns once the timing
   * service has saved it.
   * @param {'start' | 'finish'} kind
   * @param {number} [rawMs]
   */
  async function timerSend(kind, rawMs) {
    const started = performance.now();
    const label = `timer ${kind} (frame)`;
    try {
      await controlGet(
        '/timer',
        rawMs === undefined ? { send: kind } : { send: kind, rawMs: String(rawMs) },
      );
      if (measuring) {
        const list = httpTimes.get(label) ?? [];
        list.push(performance.now() - started);
        httpTimes.set(label, list);
      }
    } catch (err) {
      if (measuring) httpErrors.set(label, (httpErrors.get(label) ?? 0) + 1);
      throw err;
    }
  }

  /** The Time Keeper (or the timer) starts the next queued car. */
  async function startOne() {
    // A refill may still be on its way; wait for it rather than skip the beat.
    if (!queued.length) await queueChain;
    const head = queued.shift();
    if (!head) {
      failures.finishSkipped++;
      return;
    }
    try {
      if (opts.via === 'timer') await timerSend('start');
      else
        await http('POST /start', 'POST', `/events/${eventId}/start`, {
          cookie: timeKeepers[0].cookie,
          body: {},
        });
      onCourse.push(head);
    } catch {
      // The start may still have been saved (a lost response): resync before the next beat.
      failures.start++;
      needResync = true;
    }
    topUp();
  }

  async function finishOne() {
    const car = onCourse.shift();
    if (!car) return;
    const rawMs = serverTimed ? undefined : rawMsFor(ready.nextRun + finishIndex++);
    const op = openOp({
      kind: 'finish',
      runId: car.runId,
      participantId: car.participantId,
      t0: performance.now(),
      matches: (item) => item.status === 'F' && (rawMs === undefined || item.rawMs === rawMs),
    });
    try {
      if (opts.via === 'timer') {
        // The timer doesn't say which car it finished: the runs update shows it.
        await timerSend('finish', rawMs);
        op.httpMs = performance.now() - op.t0;
      } else {
        const { body } = await http('POST /finish', 'POST', `/events/${eventId}/finish`, {
          cookie: timeKeepers[0].cookie,
          body: rawMs === undefined ? {} : { rawMs },
        });
        op.httpMs = performance.now() - op.t0;
        if (body.matchedRunId !== car.runId) failures.finish++;
      }
    } catch {
      // Saved or not, this finish can't be measured, and the server's cars on course may no
      // longer match the local list: resync before the next beat.
      failures.finish++;
      openOps.delete(op);
      needResync = true;
      return;
    }
    // Call cones on some runs a moment later.
    if (Math.random() < opts.coneRate) {
      later(() => callCones(car), 300 + Math.random() * opts.finishEveryS * 500);
    }
  }

  /**
   * After a failed start or finish the local lists may disagree with the server (the request may
   * have been saved before the response was lost), and every later finish would be paired with
   * the wrong car. Start over from the server's state: clear the course and take the queue from
   * the Car Queuer's live list.
   */
  async function resync() {
    needResync = false;
    await queueChain;
    try {
      await http('POST /clear-course', 'POST', `/events/${eventId}/clear-course`, {
        cookie: timeKeepers[0].cookie,
        body: {},
      });
    } catch {
      needResync = true;
      return;
    }
    // Let the queue stream catch up with the last refills.
    await new Promise((resolve) => setTimeout(resolve, 500));
    onCourse.length = 0;
    queued.length = 0;
    for (const item of carQueuers[0].queue) {
      queued.push({ runId: item.id, participantId: item.participantId });
    }
    counters.resyncsAfterFailure++;
  }

  /** One beat: the oldest car finishes once the course is full, and the next car starts. */
  async function beatOnce() {
    if (needResync) await resync();
    if (needResync) return;
    if (onCourse.length >= opts.onCourse) await finishOne();
    await startOne();
  }

  /** @param {{ runId: number, participantId: number }} run */
  async function callCones(run) {
    const counter = coneCounters[coneTurn++ % coneCounters.length];
    const cones = 1 + Math.floor(Math.random() * 3);
    openOp({
      kind: 'cones',
      runId: run.runId,
      participantId: run.participantId,
      t0: performance.now(),
      matches: (item) => item.cones === cones,
    });
    try {
      await http('PUT /runs/:id/cones', 'PUT', `/runs/${run.runId}/cones`, {
        cookie: counter.cookie,
        body: { station: 1 + (coneTurn % 8), cones },
      });
    } catch {
      failures.cones++;
    }
  }

  // Finishes on a steady beat.
  const beat = setInterval(() => {
    if (performance.now() < endAt) finishChain = finishChain.then(beatOnce);
  }, opts.finishEveryS * 1000);

  /** A phone opening a results page: the page, the event, the latest runs, one run's details. */
  async function pageView() {
    try {
      if (hasWeb) await http('GET / (page)', 'GET', '//');
      await http('GET /events/:id', 'GET', `/events/${eventId}`);
      const { body } = await http(
        'GET /events/:id/runs',
        'GET',
        `/events/${eventId}/runs?limit=50`,
      );
      const pick = body.items[Math.floor(Math.random() * body.items.length)];
      if (pick) await http('GET /runs/:id', 'GET', `/runs/${pick.id}`);
    } catch {
      failures.pageView++;
    }
  }
  /** Random gap around an average (exponential, like independent people). @param {number} s */
  const gap = (s) => -Math.log(1 - Math.random()) * s * 1000;
  for (const phone of phones) {
    const view = () => {
      pageView();
      if (performance.now() < endAt) later(view, gap(opts.viewEveryS));
    };
    later(view, gap(opts.viewEveryS));
    if (opts.reconnectEveryS > 0) {
      const drop = () => {
        if (performance.now() >= endAt) return;
        counters.reconnects++;
        phone.socket.disconnect();
        later(() => phone.socket.connect(), 1000 + Math.random() * 4000);
        later(drop, gap(opts.reconnectEveryS));
      };
      later(drop, gap(opts.reconnectEveryS));
    }
  }

  // Progress line every 10 s.
  const progress = setInterval(async () => {
    const done = Math.round((performance.now() - startedAt) / 1000);
    const s = (await controlGet('/stats', { since: statsSince }).catch(() => null))?.samples.at(-1);
    if (s && !stopping) {
      console.log(
        `  ${done}s: ${allOps.filter((o) => o.kind === 'finish').length} finishes, ` +
          `server ${s.cpuPct.toFixed(0)}% CPU, ${s.rssMb.toFixed(0)} MB, ${s.sockets} sockets`,
      );
    }
  }, 10_000);

  await new Promise((resolve) => setTimeout(resolve, opts.durationS * 1000));
  clearInterval(beat);
  clearInterval(progress);
  // The play is over: no new page views, cone calls or drop-outs. Server resources cover the
  // play only, not the quiet wait that follows.
  draining = true;
  for (const t of timers) clearTimeout(t);
  await finishChain;
  await queueChain;
  /** @type {any[]} */
  const serverStats = (
    await controlGet('/stats', { since: statsSince, now: '1' }).catch(() => ({ samples: [] }))
  ).samples;
  // Give the last updates the full time before they count as missed.
  await new Promise((resolve) => setTimeout(resolve, MISS_AFTER_MS + 200));
  measuring = false;
  genLoop.disable();
  stopping = true;
  for (const c of clients) c.socket.disconnect();
  await stopLocal();

  // --- Report ---------------------------------------------------------------------------------
  const report = buildReport({
    serverMachine: `${ready.machine} · Node ${ready.node}`,
    opts,
    latency,
    allOps,
    httpTimes,
    httpErrors,
    serverStats,
    counters,
    joinTimes,
    failures,
    genLoopP99Ms: genLoop.percentile(99) / 1e6,
  });
  printReport(report);
  if (values.json) console.log(JSON.stringify(report, null, 2));
  if (report.checks.some((c) => !c.ok)) process.exitCode = 1;
}

// ---------------------------------------------------------------------------------------------
// Report

/** @param {number[]} list */
function stats(list) {
  if (!list.length) return null;
  const sorted = [...list].sort((a, b) => a - b);
  /** @param {number} p */
  const at = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
  return { n: sorted.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: sorted.at(-1) ?? 0 };
}

/** @param {any} input */
function buildReport({
  serverMachine,
  opts,
  latency,
  allOps,
  httpTimes,
  httpErrors,
  serverStats,
  counters,
  joinTimes,
  failures,
  genLoopP99Ms,
}) {
  /** @type {Record<string, ReturnType<typeof stats>>} */
  const updates = {};
  for (const [key, list] of Object.entries(latency)) updates[key] = stats(list);

  let missed = 0;
  let expected = 0;
  for (const op of allOps) {
    for (const [expect, seen] of [
      [op.expectRuns, op.seenRuns],
      [op.expectResults, op.seenResults],
    ]) {
      for (const c of expect) {
        if (op.excused.has(c)) continue;
        expected++;
        if (!seen.has(c)) missed++;
      }
    }
  }
  const all = Object.values(latency).flat();
  const late = all.filter((ms) => ms > opts.lateMs).length;
  /** @type {Record<string, ReturnType<typeof stats> & { errors: number }>} */
  const http = {};
  for (const [label, list] of httpTimes) {
    http[label] = { .../** @type {any} */ (stats(list)), errors: httpErrors.get(label) ?? 0 };
  }
  for (const [label, n] of httpErrors)
    http[label] ??= { n: 0, p50: 0, p95: 0, p99: 0, max: 0, errors: n };
  const httpAll = stats([...httpTimes.values()].flat());
  const cpu = serverStats.map((/** @type {any} */ s) => s.cpuPct);
  const server = {
    cpuAvgPct: cpu.length ? cpu.reduce((a, b) => a + b, 0) / cpu.length : 0,
    cpuPeakPct: Math.max(0, ...cpu),
    rssPeakMb: Math.max(0, ...serverStats.map((/** @type {any} */ s) => s.rssMb)),
    eventLoopP99Ms: Math.max(0, ...serverStats.map((/** @type {any} */ s) => s.loopP99Ms)),
    eventLoopMaxMs: Math.max(0, ...serverStats.map((/** @type {any} */ s) => s.loopMaxMs)),
    peakSockets: Math.max(0, ...serverStats.map((/** @type {any} */ s) => s.sockets)),
    // Every change is one save; most of a save on an SD card is waiting for the disk (COMMIT).
    saves: stats(serverStats.flatMap((/** @type {any} */ s) => s.saveList ?? [])),
    commits: stats(serverStats.flatMap((/** @type {any} */ s) => s.commitList ?? [])),
  };
  const phoneFinish = updates['finish:results:phone'] ?? updates['finish:runs:phone'];
  const finishes = allOps.filter((/** @type {any} */ o) => o.kind === 'finish').length;
  const checks = [
    ['Finish → phone standings p50', phoneFinish?.p50, TARGETS.finishToPhoneP50Ms, 'ms'],
    ['Finish → phone standings p95', phoneFinish?.p95, TARGETS.finishToPhoneP95Ms, 'ms'],
    ['Finish → phone standings p99', phoneFinish?.p99, TARGETS.finishToPhoneP99Ms, 'ms'],
    ['HTTP p95 (all routes)', httpAll?.p95, TARGETS.httpP95Ms, 'ms'],
    ['Server CPU average', server.cpuAvgPct, TARGETS.serverCpuAvgPct, '% of one core'],
    ['Server RSS peak', server.rssPeakMb, TARGETS.serverRssPeakMb, 'MB'],
    ['Server event loop delay p99', server.eventLoopP99Ms, TARGETS.eventLoopP99Ms, 'ms'],
    ['Dropped updates (seq gaps)', counters.gaps, TARGETS.droppedUpdates, ''],
    ['Missed updates', missed, TARGETS.missedUpdates, ''],
    ['Standings without the finished driver', counters.standingsWithoutDriver, 0, ''],
    [
      `Late updates (> ${opts.lateMs} ms)`,
      all.length ? late / all.length : 0,
      TARGETS.lateShare,
      'share',
    ],
    [
      'Failed requests and skipped finishes',
      Object.values(failures).reduce((a, b) => a + b, 0),
      0,
      '',
    ],
  ].map(([name, value, target, unit]) => ({
    name,
    value: value ?? null,
    target,
    unit,
    // No samples at all is a failure too: the test didn't measure what it should.
    ok: value !== undefined && value !== null && value <= target,
  }));
  return {
    serverMachine,
    client: `${platform()} ${arch()} ${cpus()[0]?.model ?? ''} ×${cpus().length}`,
    clientNode: process.versions.node,
    options: opts,
    finishes,
    coneCalls: allOps.length - finishes,
    updates,
    expectedUpdates: expected,
    missed,
    late,
    http,
    joins: stats(joinTimes),
    counters,
    failures,
    server,
    loadGeneratorLoopP99Ms: genLoopP99Ms,
    // The finishes whose standings were slowest to reach the phones. One or two far behind the
    // rest point at the server (a stall, a big message); all of them a bit slow points at Wi-Fi.
    slowestFinishes: allOps
      .map((/** @type {any} */ op, /** @type {number} */ i) => ({ op, i }))
      .filter(({ op }) => op.kind === 'finish' && op.phoneMs.length)
      .map(({ op, i }) => ({
        finish: allOps.slice(0, i + 1).filter((/** @type {any} */ o) => o.kind === 'finish').length,
        participantId: op.participantId,
        coneCall: allOps.some((/** @type {any} */ o) => o.kind === 'cones' && o.runId === op.runId),
        postMs: op.httpMs,
        ...stats(op.phoneMs),
      }))
      .sort((a, b) => (b.p50 ?? 0) - (a.p50 ?? 0))
      .slice(0, 5),
    checks,
  };
}

/** @param {any} r */
function printReport(r) {
  const ms = (/** @type {number | undefined} */ n) => (n === undefined ? '-' : `${n.toFixed(1)}`);
  const row = (/** @type {string} */ label, /** @type {any} */ s) =>
    s
      ? `  ${label.padEnd(34)} n=${String(s.n).padStart(6)}  p50 ${ms(s.p50).padStart(7)}  ` +
        `p95 ${ms(s.p95).padStart(7)}  p99 ${ms(s.p99).padStart(7)}  max ${ms(s.max).padStart(7)} ms`
      : `  ${label.padEnd(34)} no samples`;
  const names = {
    'finish:runs:phone': 'Finish → phone run list',
    'finish:results:phone': 'Finish → phone standings',
    'cones:runs:phone': 'Cone call → phone run list',
    'finish:runs:staff': 'Finish → worker screens (runs)',
    'finish:results:staff': 'Finish → Time Keeper standings',
    'cones:runs:staff': 'Cone call → worker screens',
  };
  console.log(
    `\n${r.finishes} finishes, ${r.coneCalls} cone calls, ${r.expectedUpdates} updates expected`,
  );
  console.log('Update latency (request sent → message received):');
  for (const [key, label] of Object.entries(names))
    row(label, r.updates[key]) && console.log(row(label, r.updates[key]));
  console.log('HTTP response times:');
  for (const [label, s] of Object.entries(r.http)) {
    console.log(`${row(label, s)}${s.errors ? `  (${s.errors} errors)` : ''}`);
  }
  console.log(row('Stream join (incl. snapshot)', r.joins));
  console.log('Server timing saves (one per change; session and other writes not included):');
  console.log(row('Whole save (rescore + write)', r.server.saves));
  console.log(row('…of which waiting for the disk', r.server.commits));
  console.log(
    `Server: CPU avg ${r.server.cpuAvgPct.toFixed(0)}% / peak ${r.server.cpuPeakPct.toFixed(0)}% ` +
      `of one core, RSS peak ${r.server.rssPeakMb.toFixed(0)} MB, event loop p99 ` +
      `${r.server.eventLoopP99Ms.toFixed(1)} ms / max ${r.server.eventLoopMaxMs.toFixed(1)} ms, ` +
      `${r.server.peakSockets} sockets`,
  );
  console.log(
    `Phones: ${r.counters.reconnects} Wi-Fi drop-outs, ${r.counters.snapshots} snapshots sent, ` +
      `${r.counters.resyncs} resyncs, ${r.counters.joinErrors} join errors, ` +
      `${r.counters.connectErrors} connection errors, ${r.counters.standingsWithoutDriver} standings ` +
      'without the finished driver' +
      (r.counters.resyncsAfterFailure
        ? `, ${r.counters.resyncsAfterFailure} restarts from the server's queue after a failed start or finish`
        : ''),
  );
  console.log("Slowest finishes to reach the phones' standings:");
  for (const f of r.slowestFinishes) {
    console.log(
      `  finish ${String(f.finish).padStart(3)} (driver ${f.participantId}${f.coneCall ? ', cones called' : ''}): ` +
        `${r.options.via === 'timer' ? 'timer frame' : 'POST'} ${ms(f.postMs)} ms, phones p50 ${ms(f.p50)}  p95 ${ms(f.p95)}  max ${ms(f.max)} ms (${f.n})`,
    );
  }
  if (r.loadGeneratorLoopP99Ms > 50) {
    console.log(
      `Note: the load generator itself was busy (event loop p99 ${r.loadGeneratorLoopP99Ms.toFixed(0)} ms), ` +
        'which adds to the latencies above. Try fewer spectators.',
    );
  }
  console.log('\nTargets:');
  for (const c of r.checks) {
    const value =
      c.value === null
        ? 'no samples'
        : c.unit === 'share'
          ? `${(c.value * 100).toFixed(2)}%`
          : c.value.toFixed(c.unit ? 1 : 0);
    const target =
      c.unit === 'share'
        ? `${(c.target * 100).toFixed(1)}%`
        : `${c.target}${c.unit ? ` ${c.unit}` : ''}`;
    console.log(
      `  ${c.ok ? 'PASS' : 'FAIL'}  ${c.name.padEnd(38)} ${value.padStart(10)}  (target ≤ ${target})`,
    );
  }
}
