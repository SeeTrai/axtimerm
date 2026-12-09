<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Manual Timer (phase-04b P4B.7; replaces rm's manualtimer): a stopwatch on a phone or laptop
     that feeds the event like the timing hardware. Start puts a car on course, Finish gives the
     oldest car on course its time and hands it to the next queued car. Split, reset start, reset
     finish and clear all work like the hardware buttons. A timer runs for every car on course,
     including cars started on another device or by the timer. -->
<script setup>
import { CircleHelp } from '@lucide/vue';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import * as eventsApi from '../../api/events.js';
import * as timingApi from '../../api/timing.js';
import { QUEUE_MESSAGES } from '../../carQueuer.js';
import EmptyState from '../../components/EmptyState.vue';
import PageHeader from '../../components/PageHeader.vue';
import {
  elapsedMs,
  finishBody,
  keepSplits,
  logLine,
  nextToSplit,
  startKey,
} from '../../manualTimer.js';
import { EVENTS, useConnectionStatus } from '../../realtime/socket.js';
import { joinStream } from '../../realtime/stream.js';
import { useClubsStore } from '../../stores/clubs.js';
import { useConfirmStore } from '../../stores/confirm.js';
import { useToastsStore } from '../../stores/toasts.js';
import { CHRONO_MESSAGES, formatMs } from '../../timeKeeper.js';

/** @typedef {import('../../manualTimer.js').Start} Start */
/** @typedef {import('../../manualTimer.js').LogLine} LogLine */
/** @typedef {{ id: number, participantId: number, driver: { carNumber: string, firstName: string, lastName: string } }} QueueItem */

const route = useRoute();
const clubs = useClubsStore();
const toasts = useToastsStore();
const confirm = useConfirmStore();
const { status } = useConnectionStatus();
const offline = computed(() => status.value !== 'connected');

const club = computed(() => clubs.byShort(String(route.params.clubShort)));
const loading = ref(true);
const error = ref('');
/** @type {import('vue').Ref<import('../../api/events.js').Event | null>} */
const event = ref(null);
/** @type {import('vue').Ref<Start[]>} */
const serverCourse = ref([]);
/**
 * Starts whose finish this device has sent but the chrono stream doesn't show yet: a second quick
 * Finish must take the next car, not the same one again.
 */
const reserved = ref(/** @type {Set<string>} */ (new Set()));
/** Cars on course as this device should treat them: the server's list less reserved starts. */
const onCourse = computed(() => serverCourse.value.filter((s) => !reserved.value.has(startKey(s))));
/** The server's clock minus this device's, from the last chrono message. */
const offset = ref(0);
/** @type {import('vue').Ref<QueueItem[]>} */
const queue = ref([]);
/** Queued runs this page has seen, so a finish's answer can name the car it went to. */
const seen = new Map();
/** Stamps of the starts pressed on this device (kept across a reload of the page). */
const mine = ref(/** @type {Set<string>} */ (new Set()));
/** Splits taken here, by start. */
const splits = ref(/** @type {Map<string, readonly number[]>} */ (new Map()));
/** @type {string[]} */
let finishedKeys = [];
/** @type {import('vue').Ref<LogLine[]>} */
const log = ref([]);
let logId = 0;
const busy = ref(false);
const now = ref(Date.now());
const finishOnly = ref(localStorage.getItem('axt-manual-finish-only') === '1');
watch(finishOnly, (on) => localStorage.setItem('axt-manual-finish-only', on ? '1' : '0'));

/** @type {(() => void)[]} */
let leaves = [];
let loadCount = 0;
/** @type {number | null} */
let frame = null;

const maxSplits = computed(() => Math.max(1, event.value?.numberOfSplits ?? 0));
const clock = () => ({ now: Date.now(), offset: offset.value, mine: mine.value });
const stampsKey = () => `axt-manual-stamps-${event.value?.id}`;

/** The car each start belongs to: cars start in queue order. */
const timers = computed(() =>
  onCourse.value.map((s, i) => ({
    key: startKey(s),
    item: queue.value[i] ?? null,
    ms: elapsedMs(s, { now: now.value, offset: offset.value, mine: mine.value }),
    splits: splits.value.get(startKey(s)) ?? [],
    here: s.stamp !== null && mine.value.has(s.stamp),
  })),
);
const nextUp = computed(() => queue.value[onCourse.value.length] ?? null);

/** @param {QueueItem | null | undefined} item */
const carOf = (item) =>
  item ? `#${item.driver.carNumber} ${item.driver.firstName} ${item.driver.lastName}` : 'no car';

async function load() {
  const mineLoad = ++loadCount;
  for (const leave of leaves) leave();
  leaves = [];
  loading.value = true;
  error.value = '';
  event.value = null;
  serverCourse.value = [];
  reserved.value = new Set();
  queue.value = [];
  try {
    await clubs.load();
    const { event: got } = await eventsApi.getEvent(Number(route.params.id));
    if (mineLoad !== loadCount || got.clubId !== club.value?.id) return;
    event.value = got;
    mine.value = new Set(JSON.parse(sessionStorage.getItem(stampsKey()) ?? '[]'));
    const onError = (/** @type {string} */ code) => {
      error.value =
        code === 'forbidden' ? 'You can’t time this event.' : 'Live updates stopped.';
    };
    /** @param {{ onCourse: Start[], serverTime: number }} m */
    const onChrono = (m) => {
      offset.value = m.serverTime - Date.now();
      serverCourse.value = m.onCourse;
      // A reserved start the server no longer has on course has finished there too.
      const keys = new Set(m.onCourse.map(startKey));
      reserved.value = new Set([...reserved.value].filter((k) => keys.has(k)));
      splits.value = keepSplits(splits.value, m.onCourse, finishedKeys);
      // Forget stamps of cars that are long gone; a reset finish only reaches back a few cars.
      const keep = new Set(m.onCourse.map((s) => s.stamp));
      const stamps = [...mine.value];
      mine.value = new Set(stamps.filter((s, i) => keep.has(s) || i >= stamps.length - 20));
      sessionStorage.setItem(stampsKey(), JSON.stringify([...mine.value]));
    };
    leaves = [
      joinStream(got.id, 'chrono', EVENTS.CHRONO_STATE, CHRONO_MESSAGES, {
        onInit: onChrono,
        onMessage: (_n, m) => onChrono(m),
        onError,
      }),
      joinStream(got.id, 'queue', EVENTS.QUEUE_INIT, QUEUE_MESSAGES, {
        onInit: (s) => setQueue(s.items),
        onMessage: (_n, m) => setQueue(m.items),
        onError,
      }),
    ];
  } catch (err) {
    if (mineLoad === loadCount) error.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (mineLoad === loadCount) loading.value = false;
  }
}

/** @param {QueueItem[]} items */
function setQueue(items) {
  queue.value = items;
  for (const item of items) seen.set(item.id, item);
  if (seen.size > 500) for (const id of [...seen.keys()].slice(0, 250)) seen.delete(id);
}

function tick() {
  now.value = Date.now();
  frame = requestAnimationFrame(tick);
}

onMounted(() => {
  load();
  frame = requestAnimationFrame(tick);
});
onBeforeUnmount(() => {
  loadCount++;
  for (const leave of leaves) leave();
  leaves = [];
  if (frame !== null) cancelAnimationFrame(frame);
});
watch(() => route.params.id, load);

// --- Buttons -------------------------------------------------------------------------------

/**
 * Sends one command and logs it. Start, split and finish never wait for one another: cars can
 * start a second apart.
 * @param {string} action
 * @param {() => Promise<string | { warn: string }>} send Resolves to the log text.
 */
async function sendLogged(action, send) {
  const id = ++logId;
  log.value = logLine(log.value, { id, action, state: 'sending', text: 'Sending…' });
  try {
    const text = await send();
    log.value = logLine(
      log.value,
      typeof text === 'string'
        ? { id, action, state: 'ok', text }
        : { id, action, state: 'warn', text: text.warn },
    );
    if (typeof text !== 'string') toasts.push(text.warn, { kind: 'error' });
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.value = logLine(log.value, { id, action, state: 'failed', text: message });
    toasts.error(`${action} failed: ${message}`);
    return false;
  }
}

function blocked() {
  if (!offline.value) return false;
  toasts.error('Not connected. Wait for the connection to come back, then try again.');
  return true;
}

function doStart() {
  const current = event.value;
  if (!current || blocked()) return;
  const at = Date.now();
  const stamp = String(at);
  mine.value = new Set([...mine.value, stamp]);
  sessionStorage.setItem(stampsKey(), JSON.stringify([...mine.value]));
  const car = nextUp.value;
  sendLogged('Start', async () => {
    await timingApi.start(current.id, stamp);
    return car ? `${carOf(car)} on course` : { warn: 'Started, but no car is queued.' };
  });
}

function doSplit() {
  if (blocked()) return;
  const c = clock();
  const target = nextToSplit(onCourse.value, splits.value, maxSplits.value);
  if (!target) {
    toasts.error('No car on course is waiting for a split.');
    return;
  }
  const key = startKey(target);
  const ms = elapsedMs(target, c);
  splits.value = new Map(splits.value).set(key, [...(splits.value.get(key) ?? []), ms]);
  const index = onCourse.value.indexOf(target);
  log.value = logLine(log.value, {
    id: ++logId,
    action: 'Split',
    state: 'ok',
    text: `${formatMs(ms)} for ${carOf(queue.value[index])} (sent with its finish)`,
  });
}

function doFinish() {
  const current = event.value;
  if (!current || blocked()) return;
  const done = finishBody(onCourse.value, splits.value, clock());
  if (!done) {
    toasts.error('No car is on course to finish.');
    return;
  }
  finishedKeys = [...finishedKeys, done.key].slice(-10);
  reserved.value = new Set([...reserved.value, done.key]);
  sendLogged('Finish', async () => {
    const result = await timingApi.finish(current.id, done.body);
    const time = done.body.rawMs !== undefined ? formatMs(done.body.rawMs) : 'Timed by the server';
    if (result.matchedRunId === null) {
      return { warn: `${time}: no car was queued. The time was kept as a raw time.` };
    }
    return `${time} → ${carOf(seen.get(result.matchedRunId))}`;
  }).then((ok) => {
    // Refused: the car is still on course on the server.
    if (!ok) reserved.value = new Set([...reserved.value].filter((k) => k !== done.key));
  });
}

/**
 * @param {string} action
 * @param {() => Promise<string>} send
 */
async function command(action, send) {
  if (blocked() || busy.value) return;
  busy.value = true;
  try {
    await sendLogged(action, send);
  } finally {
    busy.value = false;
  }
}

async function doResetStart() {
  const current = event.value;
  if (!current) return;
  const last = onCourse.value.at(-1);
  if (!last) {
    toasts.error('No car is on course.');
    return;
  }
  const car = queue.value[onCourse.value.length - 1];
  await command('Reset start', async () => {
    await timingApi.resetStart(current.id);
    return `${carOf(car)} back at the start`;
  });
}

async function doResetFinish() {
  const current = event.value;
  if (!current) return;
  const ok = await confirm.ask({
    title: 'Reset the last finish?',
    message:
      'The last car to finish loses its time and goes back on course, first in line for the next finish.',
    confirmLabel: 'Reset finish',
    danger: true,
  });
  if (!ok) return;
  await command('Reset finish', async () => {
    const { resetRunId } = await timingApi.resetFinish(current.id);
    // The car comes back on course; nothing this device sent is still waiting.
    reserved.value = new Set();
    return `${carOf(seen.get(resetRunId))} back on course`;
  });
}

async function doClear() {
  const current = event.value;
  if (!current) return;
  const ok = await confirm.ask({
    title: 'Clear every car on course?',
    message: `${onCourse.value.length} running timers stop. Queued cars stay queued; their runs get no time.`,
    confirmLabel: 'Clear all',
    danger: true,
  });
  if (!ok) return;
  await command('Clear all', async () => {
    await timingApi.clearCourse(current.id);
    splits.value = new Map();
    reserved.value = new Set();
    return 'Course cleared';
  });
}

/**
 * Times are taken when the button goes down, not when it comes back up: a tap's click comes a
 * little later, and that would be in the time. A key press (Enter, Space) still works as a click.
 * @param {PointerEvent} e
 * @param {() => void} fn
 */
function onDown(e, fn) {
  if (e.button !== 0) return;
  e.preventDefault();
  fn();
}
/**
 * @param {MouseEvent} e
 * @param {() => void} fn
 */
function onKeyClick(e, fn) {
  if (e.detail === 0) fn();
}
</script>

<template>
  <section class="stack timer console-fill">
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <PageHeader title="Manual Timer" description="A stopwatch that times the event like the timing hardware">
        <template #actions>
          <details class="help">
            <summary class="icon-btn" aria-label="How the manual timer works"><CircleHelp :size="20" aria-hidden="true" /></summary>
            <p>
              Press Start as a car leaves and Finish as the oldest car on course crosses the line;
              the time goes to the next queued car. Times are taken when the button goes down. A
              car started on this device is timed on this device’s clock; one started elsewhere is
              timed by the server. Split records the next split of the oldest car still waiting
              for one and is sent with its finish. Reset start drops the newest start (a false
              start); reset finish gives the last car back its place on course.
            </p>
          </details>
        </template>
      </PageHeader>

      <p v-if="offline" class="alert" role="alert">Not connected. The buttons are blocked until the connection is back.</p>
      <p v-if="queue.length === 0" class="alert" role="status" data-testid="no-queue">No car is queued. A finish will be kept as a raw time only.</p>
      <p v-else class="muted" data-testid="next-up">Next to start: <strong>{{ carOf(nextUp) }}</strong></p>

      <!-- UI redesign step 10: from a tablet up the buttons fill the left of the window and the cars
           on course, the fixes and the log sit on the right, so nothing scrolls away mid-run. -->
      <div class="mt-grid">
      <div class="pad" :class="{ 'finish-only': finishOnly }">
        <button
          v-if="!finishOnly"
          class="btn big start"
          type="button"
          :disabled="offline"
          @pointerdown="onDown($event, doStart)"
          @click="onKeyClick($event, doStart)"
        >
          Start
        </button>
        <button
          class="btn btn-primary big finish"
          type="button"
          :disabled="offline || onCourse.length === 0"
          @pointerdown="onDown($event, doFinish)"
          @click="onKeyClick($event, doFinish)"
        >
          Finish
        </button>
        <button
          class="btn split"
          type="button"
          :disabled="offline || onCourse.length === 0"
          @pointerdown="onDown($event, doSplit)"
          @click="onKeyClick($event, doSplit)"
        >
          Split
        </button>
      </div>

      <div class="mt-side">
      <h2 class="section-title">On course ({{ onCourse.length }})</h2>
      <ol class="timers" data-testid="timers">
        <li v-for="t in timers" :key="t.key" class="timer-row">
          <span class="car">{{ carOf(t.item) }}<span v-if="!t.here" class="muted"> · started elsewhere</span></span>
          <span class="clock">{{ formatMs(t.ms) }}</span>
          <span v-if="t.splits.length" class="muted splits">Split {{ t.splits.map(formatMs).join(' · ') }}</span>
        </li>
      </ol>
      <p v-if="onCourse.length === 0" class="muted">No car is on course.</p>

      <div class="actions">
        <button v-if="!finishOnly" class="btn" type="button" :disabled="offline || busy || onCourse.length === 0" @click="doResetStart">Reset start</button>
        <button class="btn" type="button" :disabled="offline || busy" @click="doResetFinish">Reset finish</button>
        <button class="btn btn-danger" type="button" :disabled="offline || busy || onCourse.length === 0" @click="doClear">Clear all</button>
        <label class="check">
          <input v-model="finishOnly" type="checkbox" />
          Finish only (starts come from another device or the timer)
        </label>
      </div>

      <h2 class="section-title">Sent from this device</h2>
      <ol class="log" data-testid="timer-log">
        <li v-for="line in log" :key="line.id" :class="line.state">
          <strong>{{ line.action }}</strong> {{ line.text }}
        </li>
      </ol>
      <p v-if="log.length === 0" class="muted">Nothing sent yet.</p>
      </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.mt-grid {
  display: grid;
  gap: var(--space-3);
}
.mt-side {
  display: grid;
  align-content: start;
  gap: var(--space-2);
}
@media (min-width: 40rem) {
  .timer {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }
  .mt-grid {
    flex: 1;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    min-height: 0;
  }
  /* The buttons take the whole height: Start and Finish share it, Split is a strip below. */
  .pad {
    grid-template-rows: minmax(0, 1fr) auto;
  }
  .big {
    min-height: 0;
    height: 100%;
  }
  .mt-side {
    min-height: 0;
    overflow-y: auto;
  }
}
@media (min-width: 75rem) {
  .mt-grid {
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
  }
}
.help summary {
  list-style: none;
  cursor: pointer;
}
.help p {
  max-width: 24rem;
}
.pad {
  display: grid;
  gap: var(--space-2);
  grid-template-columns: 1fr 1fr;
}
.pad .split {
  grid-column: 1 / -1;
  min-height: calc(var(--tap-target) * 1.3);
  font-size: var(--font-size-3);
}
.pad.finish-only .finish {
  grid-column: 1 / -1;
}
.big {
  min-height: calc(var(--tap-target) * 3);
  font-size: var(--font-size-5);
  font-weight: 700;
  touch-action: manipulation;
  user-select: none;
}
.section-title {
  margin: 0;
  font-size: var(--font-size-3);
}
.timers,
.log {
  display: grid;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}
.timer-row {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 0 var(--space-2);
  align-items: baseline;
  padding: var(--space-2);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-2);
  background: var(--color-surface);
}
.clock {
  font-size: var(--font-size-5);
  font-variant-numeric: tabular-nums;
  font-weight: 700;
}
.splits {
  grid-column: 1 / -1;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}
.log li {
  padding: var(--space-1) var(--space-2);
  border-left: calc(var(--border-width) * 3) solid var(--color-border);
}
.log .ok {
  border-left-color: var(--color-ok);
}
.log .warn {
  border-left-color: var(--color-warn);
}
.log .failed {
  border-left-color: var(--color-danger);
}
</style>
