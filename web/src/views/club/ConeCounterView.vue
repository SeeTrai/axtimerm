<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Cone Counter (phase-04b P4B.6; replaces rm's conecounter and conecounter2): a box for the last
     few finished cars and every queued car, in run order, so a box stays put as its car finishes.
     Advanced mode (the event's default): tap a car, pick the station, the cones and a result.
     Basic mode: big −1 / +1 on each box. Several counters can work at once; changes arrive live.
     UI redesign step 3: a console that fills the window (half a laptop beside the Time Keeper,
     a tablet, a phone) with a grid of tiles, the counter's own station in the toolbar, and a
     switch between counting by station and basic +1 on this screen. -->
<script setup>
import { CircleHelp, Flag } from '@lucide/vue';
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import * as eventsApi from '../../api/events.js';
import * as participantsApi from '../../api/participants.js';
import * as timingApi from '../../api/timing.js';
import { QUEUE_MESSAGES } from '../../carQueuer.js';
import AppDialog from '../../components/AppDialog.vue';
import ConeBoxBody from '../../components/ConeBoxBody.vue';
import EmptyState from '../../components/EmptyState.vue';
import {
  boxStates,
  coneBoxes,
  MAX_STATION_CONES,
  STATIONS,
  stationCones,
  stationLabel,
} from '../../coneCounter.js';
import { EVENTS, useConnectionStatus } from '../../realtime/socket.js';
import { joinStream } from '../../realtime/stream.js';
import { useClubsStore } from '../../stores/clubs.js';
import { useToastsStore } from '../../stores/toasts.js';
import {
  CHRONO_MESSAGES,
  PENALTY_LABELS,
  RUNS_MESSAGES,
  removeRuns,
  sortRuns,
  upsertRuns,
} from '../../timeKeeper.js';

/** @typedef {import('../../coneCounter.js').ConeRun} ConeRun */
/** @typedef {import('../../timeKeeper.js').Penalty} Penalty */
/** @typedef {{ id: number, carNumber: string, firstName: string, lastName: string, className: string, runGroupId: number | null }} Driver */

const route = useRoute();
const clubs = useClubsStore();
const toasts = useToastsStore();
const { status } = useConnectionStatus();
const offline = computed(() => status.value !== 'connected');

const club = computed(() => clubs.byShort(String(route.params.clubShort)));
const loading = ref(true);
const error = ref('');
/** @type {import('vue').Ref<import('../../api/events.js').Event | null>} */
const event = ref(null);
/** Drivers by id: queue items bring theirs, finished runs look theirs up here. */
const drivers = ref(/** @type {Map<number, Driver>} */ (new Map()));
/** @type {import('vue').Ref<(ConeRun & { driver: Driver })[]>} */
const queue = ref([]);
/** @type {import('vue').Ref<ConeRun[]>} */
const finished = ref([]);
const busy = ref(false);
/** Starts of the cars on course, oldest first (chrono stream). */
const onCourse = ref(/** @type {{ at: number }[]} */ ([]));
/** Server clock minus this device's clock, for the running clocks. */
const clockOffset = ref(0);

/** @type {(() => void)[]} */
let leaves = [];
let loadCount = 0;
/** @type {ReturnType<typeof setInterval> | null} */
let eventTimer = null;

/** @returns {Storage | null} */
function storage(/** @type {'localStorage' | 'sessionStorage'} */ kind) {
  try {
    return window[kind];
  } catch {
    return null;
  }
}
/**
 * This screen's counting mode. The event setting is the default; a counter can switch here, for
 * this event, until the tab closes (a basic counter who gets station calls, or the reverse).
 */
const modeChoice = ref(/** @type {'basic' | 'advanced' | null} */ (null));
const modeKey = () => `axtime.coneCounter.mode.${route.params.id}`;
function readModeChoice() {
  const saved = storage('sessionStorage')?.getItem(modeKey());
  modeChoice.value = saved === 'basic' || saved === 'advanced' ? saved : null;
}
/** @param {'basic' | 'advanced'} mode */
function setMode(mode) {
  modeChoice.value = mode;
  storage('sessionStorage')?.setItem(modeKey(), mode);
}
const basic = computed(() => (modeChoice.value ?? event.value?.coneCounterMode) === 'basic');
const states = computed(() => boxStates(boxes.value, queue.value, onCourse.value.length));
/** @param {ConeRun} r */
const startOf = (r) => {
  const i = queue.value.findIndex((q) => q.id === r.id);
  return i >= 0 ? onCourse.value[i] : undefined;
};
const groupById = computed(() => new Map((event.value?.runGroups ?? []).map((g) => [g.id, g])));
const boxes = computed(() =>
  coneBoxes(
    /** @type {ConeRun[]} */ (finished.value),
    /** @type {ConeRun[]} */ (queue.value),
  ),
);
/** @param {ConeRun} r */
const driverOf = (r) => drivers.value.get(r.participantId);

async function loadDrivers() {
  const current = event.value;
  if (!current) return;
  const mine = loadCount;
  try {
    const { items } = await participantsApi.listParticipants(current.id);
    if (mine === loadCount) drivers.value = new Map(items.map((p) => [p.id, p]));
  } catch (err) {
    toasts.error(err);
  }
}

/** A finished run whose driver this page doesn't know yet (an unknown car, or a swap). */
function checkDrivers() {
  if (finished.value.some((r) => !drivers.value.has(r.participantId))) loadDrivers();
}

async function load() {
  const mine = ++loadCount;
  for (const leave of leaves) leave();
  leaves = [];
  loading.value = true;
  error.value = '';
  event.value = null;
  queue.value = [];
  finished.value = [];
  onCourse.value = [];
  readModeChoice();
  try {
    await clubs.load();
    const { event: got } = await eventsApi.getEvent(Number(route.params.id));
    if (mine !== loadCount || got.clubId !== club.value?.id) return;
    event.value = got;
    await loadDrivers();
    if (mine !== loadCount) return;
    const onError = (/** @type {string} */ code) => {
      error.value =
        code === 'forbidden' ? 'You can’t count cones for this event.' : 'Live updates stopped.';
    };
    leaves = [
      joinStream(got.id, 'queue', EVENTS.QUEUE_INIT, QUEUE_MESSAGES, {
        onInit: (s) => setQueue(s.items),
        onMessage: (_n, m) => setQueue(m.items),
        onError,
      }),
      joinStream(got.id, 'runs', EVENTS.RUNS_INIT, RUNS_MESSAGES, {
        onInit: (s) => {
          finished.value = sortRuns(s.items);
          checkDrivers();
          refreshEvent();
        },
        onMessage: (name, m) => {
          finished.value =
            name === EVENTS.RUNS_REMOVE
              ? removeRuns(finished.value, m.ids)
              : upsertRuns(finished.value, m.items);
          checkDrivers();
        },
        onError,
      }),
      joinStream(got.id, 'chrono', EVENTS.CHRONO_STATE, CHRONO_MESSAGES, {
        onInit: (s) => {
          onCourse.value = s.onCourse;
          if (typeof s.serverTime === 'number') clockOffset.value = s.serverTime - Date.now();
        },
        onMessage: (_n, m) => {
          onCourse.value = m.onCourse;
          if (typeof m.serverTime === 'number') clockOffset.value = m.serverTime - Date.now();
        },
        onError,
      }),
    ];
  } catch (err) {
    if (mine === loadCount) error.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (mine === loadCount) loading.value = false;
  }
}

/** @param {(ConeRun & { driver: Driver })[]} items */
function setQueue(items) {
  queue.value = items;
  const next = new Map(drivers.value);
  for (const item of items) next.set(item.driver.id, item.driver);
  drivers.value = next;
}

async function refreshEvent() {
  const current = event.value;
  if (!current) return;
  const mine = loadCount;
  try {
    const { event: got } = await eventsApi.getEvent(current.id);
    // The mode or run groups can change in event setup while the counter works.
    if (mine === loadCount && event.value?.id === got.id) event.value = got;
  } catch {
    // Keep what is shown; the next refresh tries again.
  }
}

onMounted(() => {
  load();
  eventTimer = setInterval(refreshEvent, 30_000);
});
onBeforeUnmount(() => {
  loadCount++;
  for (const leave of leaves) leave();
  leaves = [];
  if (eventTimer) clearInterval(eventTimer);
});
watch(() => route.params.id, load);

/**
 * @param {ConeRun} r
 * @param {{ station: number, cones: number, penalty?: Penalty } | { delta: 1 | -1 }} body
 */
async function send(r, body) {
  if (offline.value) {
    toasts.error('Not connected. Wait for the connection to come back, then try again.');
    return false;
  }
  if (busy.value) return false;
  busy.value = true;
  try {
    await timingApi.setCones(r.id, body);
    return true;
  } catch (err) {
    toasts.error(err);
    return false;
  } finally {
    busy.value = false;
  }
}

// --- Advanced mode: station, cones, result --------------------------------------------------

const pickOpen = ref(false);
/** @type {import('vue').Ref<ConeRun | null>} */
const picking = ref(null);
const pick = reactive({ station: 0, cones: 0, penalty: /** @type {Penalty} */ ('') });
/**
 * The counter's own station, picked in the toolbar and kept on this device: every tap starts
 * there. Saving a call at another station in the picker moves it.
 */
const STATION_KEY = 'axtime.coneCounter.station';
const savedStation = Number(storage('localStorage')?.getItem(STATION_KEY));
const lastStation = ref(STATIONS.includes(savedStation) ? savedStation : 0);
watch(lastStation, (s) => storage('localStorage')?.setItem(STATION_KEY, String(s)));

/** @param {ConeRun} r */
function openPick(r) {
  picking.value = r;
  pick.station = lastStation.value;
  pick.cones = stationCones(r.coneHits, pick.station);
  pick.penalty = r.penalty;
  pickOpen.value = true;
}
/** @param {number} station */
function chooseStation(station) {
  pick.station = station;
  // Start from what this station already called on this run.
  pick.cones = stationCones(picking.value?.coneHits, station);
}
async function savePick() {
  const r = picking.value;
  if (!r) return;
  lastStation.value = pick.station;
  // Send the result only when this counter changed it: a DNF someone else set while the picker
  // was open must not be cleared by a cone call.
  const ok = await send(r, {
    station: pick.station,
    cones: pick.cones,
    ...(pick.penalty !== r.penalty ? { penalty: pick.penalty } : {}),
  });
  if (ok) {
    pickOpen.value = false;
    const driver = driverOf(r);
    toasts.success(
      `#${driver?.carNumber ?? '?'}: ${pick.cones} at ${stationLabel(pick.station)}${pick.penalty ? `, ${PENALTY_LABELS[pick.penalty]}` : ''}`,
    );
  }
}
const CONE_CHOICES = Array.from({ length: MAX_STATION_CONES + 1 }, (_, i) => i);
</script>

<template>
  <section class="counter console-fill">
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <div class="cc-toolbar">
        <h1>Cone Counter</h1>
        <fieldset class="mode">
          <legend class="visually-hidden">Counting</legend>
          <button class="seg" type="button" :aria-pressed="!basic" @click="setMode('advanced')">By station</button>
          <button class="seg" type="button" :aria-pressed="basic" @click="setMode('basic')">Basic +1</button>
        </fieldset>
        <span class="on-course" data-testid="cc-on-course"><Flag :size="16" aria-hidden="true" /> {{ onCourse.length }} on course</span>
        <span class="spacer" />
        <details class="help">
          <summary class="icon-btn" aria-label="How to count cones"><CircleHelp :size="20" aria-hidden="true" /></summary>
          <p>
            Each tile is a car, in the order they run: the last three finished, the cars on course,
            then the queue. A tile stays where it is when its car finishes. By station: pick your
            station once, then tap a car and its cones (and a DNF, off course or rerun if called).
            Saving a station again replaces that station’s count. Basic: tap +1 for each cone.
          </p>
        </details>
      </div>

      <fieldset v-if="!basic" class="stations">
        <legend>Your station</legend>
        <button
          v-for="s in STATIONS"
          :key="s"
          class="station"
          type="button"
          :aria-pressed="lastStation === s"
          :aria-label="s === 0 ? 'My station: not given' : `My station: ${s}`"
          @click="lastStation = s"
        >{{ s === 0 ? '??' : s }}</button>
      </fieldset>

      <p v-if="offline" class="alert" role="alert">Not connected. Cone calls are blocked until the connection is back.</p>

      <ol class="boxes" :class="{ basic }" data-testid="cone-boxes">
        <li
          v-for="r in boxes"
          :key="r.id"
          class="box"
          :class="`is-${states.get(r.id)}`"
          :data-car="driverOf(r)?.carNumber"
          :data-state="states.get(r.id)"
        >
          <button
            v-if="!basic"
            class="box-main"
            type="button"
            :disabled="offline || busy"
            @click="openPick(r)"
          >
            <span class="visually-hidden">Enter cones for car </span>
            <ConeBoxBody :run="r" :driver="driverOf(r)" :color="groupById.get(driverOf(r)?.runGroupId ?? -1)?.color" :stations="true" :state="states.get(r.id)" :start="startOf(r)" :offset="clockOffset" />
          </button>
          <div v-else class="box-main">
            <ConeBoxBody :run="r" :driver="driverOf(r)" :color="groupById.get(driverOf(r)?.runGroupId ?? -1)?.color" :stations="false" :state="states.get(r.id)" :start="startOf(r)" :offset="clockOffset" />
          </div>
          <div v-if="basic" class="plus-minus">
            <button class="btn" type="button" :disabled="offline || busy || r.cones === 0" :aria-label="`One cone less for #${driverOf(r)?.carNumber ?? '?'}`" @click="send(r, { delta: -1 })">−1</button>
            <button class="btn btn-primary" type="button" :disabled="offline || busy" :aria-label="`One cone more for #${driverOf(r)?.carNumber ?? '?'}`" @click="send(r, { delta: 1 })">+1</button>
          </div>
        </li>
      </ol>
      <p v-if="boxes.length === 0" class="muted">No cars queued or finished yet.</p>

      <AppDialog v-model:open="pickOpen" :title="picking ? `Cones for #${driverOf(picking)?.carNumber ?? '?'} ${driverOf(picking)?.firstName ?? ''}` : 'Enter cones'">
        <form class="stack" data-testid="cone-pick" @submit.prevent="savePick">
          <fieldset class="choices">
            <legend>Station</legend>
            <button
              v-for="s in STATIONS"
              :key="s"
              class="key"
              type="button"
              :aria-pressed="pick.station === s"
              :aria-label="s === 0 ? 'Station not given' : `Station ${s}`"
              @click="chooseStation(s)"
            >
              {{ stationLabel(s) }}
            </button>
          </fieldset>
          <fieldset class="choices">
            <legend>Cones at {{ stationLabel(pick.station) }}</legend>
            <button v-for="n in CONE_CHOICES" :key="n" class="key" type="button" :aria-pressed="pick.cones === n" :aria-label="`${n} cones`" @click="pick.cones = n">
              {{ n }}
            </button>
          </fieldset>
          <fieldset class="choices">
            <legend>Result</legend>
            <button v-for="(label, key) in PENALTY_LABELS" :key="key" class="key wide" type="button" :aria-pressed="pick.penalty === key" @click="pick.penalty = key">
              {{ label }}
            </button>
          </fieldset>
          <div class="form-actions">
            <button class="btn" type="button" @click="pickOpen = false">Cancel</button>
            <button class="btn btn-primary" type="submit" :disabled="busy || offline">Save</button>
          </div>
        </form>
      </AppDialog>
    </template>
  </section>
</template>

<style scoped>
/* A console that fills the window from 40rem up (base.css .console-fill): only the tile grid
   scrolls. Tiles are at least 10rem wide, so half a laptop gets three or four columns and a phone
   two. */
.counter {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.cc-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
}
.cc-toolbar h1 {
  font-size: var(--font-size-4);
}
.spacer {
  flex: 1;
}
.mode {
  display: inline-flex;
  margin: 0;
  border: 0;
  padding: var(--space-1);
  border-radius: var(--radius-2);
  background: var(--color-surface-2);
}
.seg {
  min-height: var(--space-6);
  padding: 0 var(--space-3);
  border: 0;
  border-radius: var(--radius-1);
  background: none;
  color: var(--color-text-muted);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.seg[aria-pressed='true'] {
  background: var(--color-surface);
  color: var(--color-text);
}
.on-course {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  font-weight: 600;
}
.help summary {
  list-style: none;
  cursor: pointer;
}
.help p {
  max-width: 24rem;
}
.stations {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  align-items: center;
  padding: 0;
  border: 0;
}
.stations legend {
  float: left;
  margin-inline-end: var(--space-2);
  color: var(--color-text-muted);
  font-weight: 600;
}
.station {
  min-width: 2.5rem;
  min-height: var(--tap-target);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-2);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}
.station[aria-pressed='true'] {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: var(--color-accent-text);
}
@media (min-width: 40rem) {
  /* Stay inside the window so the tile grid scrolls, not the page. */
  .counter {
    flex: 1;
    min-height: 0;
  }
}
@media (max-width: 40rem) {
  .stations {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
  }
  .stations legend {
    float: none;
    margin-bottom: var(--space-1);
  }
}
.boxes {
  display: grid;
  flex: 1;
  grid-template-columns: repeat(auto-fill, minmax(min(10rem, 40%), 1fr));
  grid-auto-rows: min-content;
  align-content: start;
  gap: var(--space-2);
  min-height: 0;
  overflow-y: auto;
  padding: 0;
  margin: 0;
  list-style: none;
}
.box {
  position: relative;
  display: flex;
  flex-direction: column;
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-2);
  background: var(--color-surface);
}
.box.is-done {
  border-style: dashed;
  background: var(--color-surface-2);
}
.box.is-course {
  border-color: var(--color-accent);
  box-shadow: inset 0 0 0 var(--border-width) var(--color-accent);
}
.box.is-next {
  border-color: var(--color-text-muted);
}
.box-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-1);
  width: 100%;
  min-width: 0;
  min-height: calc(var(--tap-target) * 2.4);
  padding: var(--space-2) var(--space-3) var(--space-2) calc(var(--space-3) + var(--space-1));
  border: 0;
  border-radius: inherit;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  text-align: left;
}
button.box-main {
  cursor: pointer;
}
button.box-main:hover:not(:disabled) {
  background: var(--color-accent-soft);
}
.plus-minus {
  display: grid;
  gap: var(--space-2);
  grid-template-columns: 1fr 2fr;
  padding: 0 var(--space-2) var(--space-2) calc(var(--space-2) + var(--space-1));
}
.plus-minus .btn {
  min-height: calc(var(--tap-target) * 1.2);
  font-size: var(--font-size-4);
}
.choices {
  display: grid;
  gap: var(--space-1);
  grid-template-columns: repeat(auto-fill, minmax(3.5rem, 1fr));
  padding: 0;
  border: 0;
}
.choices legend {
  margin-bottom: var(--space-1);
  font-weight: 600;
}
.key {
  min-height: var(--tap-target);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-3);
  font-weight: 600;
  cursor: pointer;
}
.key.wide {
  grid-column: span 2;
  font-size: var(--font-size-2);
}
.key[aria-pressed='true'] {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: var(--color-accent-text);
}
</style>
