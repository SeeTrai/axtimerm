<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- Cone Counter (phase-04b P4B.6; replaces rm's conecounter and conecounter2): a box for the last
     few finished cars and every queued car, in run order, so a box stays put as its car finishes.
     Advanced mode (the event's default): tap a car, pick the station, the cones and a result.
     Basic mode: big −1 / +1 on each box. Several counters can work at once; changes arrive live. -->
<script setup>
import { CircleHelp } from '@lucide/vue';
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import * as eventsApi from '../../api/events.js';
import * as participantsApi from '../../api/participants.js';
import * as timingApi from '../../api/timing.js';
import { QUEUE_MESSAGES } from '../../carQueuer.js';
import AppDialog from '../../components/AppDialog.vue';
import ConeBoxBody from '../../components/ConeBoxBody.vue';
import EmptyState from '../../components/EmptyState.vue';
import PageHeader from '../../components/PageHeader.vue';
import {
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

/** @type {(() => void)[]} */
let leaves = [];
let loadCount = 0;
/** @type {ReturnType<typeof setInterval> | null} */
let eventTimer = null;

const basic = computed(() => event.value?.coneCounterMode === 'basic');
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
/** Stations a counter used last, so the next car starts there. */
const lastStation = ref(0);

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
  <section class="stack counter">
    <p v-if="club && event"><RouterLink :to="`/c/${club.shortName}/events/${event.id}`">← {{ event.name }}</RouterLink></p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <PageHeader title="Cone Counter" :description="basic ? 'Basic: tap +1 for each cone' : 'Tap a car to enter a cone call'">
        <template #actions>
          <details class="help">
            <summary class="icon-btn" aria-label="How to count cones"><CircleHelp :size="20" aria-hidden="true" /></summary>
            <p>
              Each box is a car, in the order they run: the last three finished, then the queue. A
              box stays where it is when its car finishes. Course workers call cones by station;
              tap the car, pick the station and the cones there, and a DNF, off course or rerun if
              called. Saving a station again replaces that station’s count.
            </p>
          </details>
        </template>
      </PageHeader>

      <p v-if="offline" class="alert" role="alert">Not connected. Cone calls are blocked until the connection is back.</p>

      <ol class="boxes" data-testid="cone-boxes">
        <li v-for="r in boxes" :key="r.id" class="box" :class="{ done: r.status === 'F' }" :data-car="driverOf(r)?.carNumber">
          <button
            v-if="!basic"
            class="box-main"
            type="button"
            :disabled="offline || busy"
            @click="openPick(r)"
          >
            <span class="visually-hidden">Enter cones for car </span>
            <ConeBoxBody :run="r" :driver="driverOf(r)" :color="groupById.get(driverOf(r)?.runGroupId ?? -1)?.color" :stations="true" />
          </button>
          <div v-else class="box-main">
            <ConeBoxBody :run="r" :driver="driverOf(r)" :color="groupById.get(driverOf(r)?.runGroupId ?? -1)?.color" :stations="false" />
          </div>
          <div v-if="basic" class="basic">
            <button class="btn big" type="button" :disabled="offline || busy || r.cones === 0" :aria-label="`One cone less for #${driverOf(r)?.carNumber ?? '?'}`" @click="send(r, { delta: -1 })">−1</button>
            <button class="btn btn-primary big" type="button" :disabled="offline || busy" :aria-label="`One cone more for #${driverOf(r)?.carNumber ?? '?'}`" @click="send(r, { delta: 1 })">+1</button>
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
.counter {
  max-width: 40rem;
}
.help summary {
  list-style: none;
  cursor: pointer;
}
.help p {
  max-width: 24rem;
}
.boxes {
  display: grid;
  gap: var(--space-2);
  padding: 0;
  margin: 0;
  list-style: none;
}
.box {
  display: grid;
  gap: var(--space-1);
  border: calc(var(--border-width) * 2) solid var(--color-border);
  border-radius: var(--radius-2);
  background: var(--color-surface);
}
.box.done {
  border-style: dashed;
}
.box-main {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  width: 100%;
  min-height: calc(var(--tap-target) * 1.3);
  padding: var(--space-2);
  border: 0;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  text-align: left;
}
button.box-main {
  cursor: pointer;
}
.basic {
  display: grid;
  gap: var(--space-2);
  grid-template-columns: 1fr 2fr;
  padding: 0 var(--space-2) var(--space-2);
}
.big {
  min-height: calc(var(--tap-target) * 1.3);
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
