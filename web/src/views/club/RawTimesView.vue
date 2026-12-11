<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Raw times (phase-04b P4B.8; replaces rm's times and eventtimes pages): every time and button
     the timer, the manual timer or the Time Keeper sent, with the car and driver of the run each
     finish went to. A finish with no run (none was queued, or its run was deleted since: the link
     is cleared then) is marked, which helps sort out a missed or extra time. UI redesign step 20
     added search (car, driver, time, run), "Show" chips and sorting by any column.
     Read again whenever the course or the runs change. -->
<script setup>
import { ArrowDown, ArrowUp, ArrowUpDown, TriangleAlert } from '@lucide/vue';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import * as eventsApi from '../../api/events.js';
import * as participantsApi from '../../api/participants.js';
import * as timingApi from '../../api/timing.js';
import EmptyState from '../../components/EmptyState.vue';
import FilterChips from '../../components/FilterChips.vue';
import PageHeader from '../../components/PageHeader.vue';
import SearchField from '../../components/SearchField.vue';
import SelectField from '../../components/SelectField.vue';
import { useAllRuns } from '../../composables/useAllRuns.js';
import {
  filterRawRows,
  nextSort,
  rawRows,
  showCounts,
  showOptions,
  sortRawRows,
  sourceOptions,
} from '../../rawTimes.js';
import { EVENTS } from '../../realtime/socket.js';
import { joinStream } from '../../realtime/stream.js';
import { useClubsStore } from '../../stores/clubs.js';
import { CHRONO_MESSAGES } from '../../timeKeeper.js';

/** @typedef {import('../../runPages.js').Entry} Entry */
/** @typedef {import('../../rawTimes.js').RawSortKey} RawSortKey */

const route = useRoute();
const clubs = useClubsStore();
const club = computed(() => clubs.byShort(String(route.params.clubShort)));
const loading = ref(true);
const error = ref('');
/** @type {import('vue').Ref<import('../../api/events.js').Event | null>} */
const event = ref(null);
const eventId = computed(() => event.value?.id ?? null);
/** @type {import('vue').Ref<import('../../api/timing.js').TimerEvent[]>} */
const items = ref([]);
const entries = ref(/** @type {Map<number, Entry>} */ (new Map()));
let loadCount = 0;
/** @type {(() => void) | null} */
let leaveChrono = null;
/** @type {ReturnType<typeof setTimeout> | null} */
let refreshTimer = null;

const onStreamError = (/** @type {string} */ code) => {
  error.value = code === 'forbidden' ? 'You can’t see this event’s raw times.' : 'Live updates stopped.';
};

// Every finished run, live, for the run numbers and drivers. A change to the runs (a finish, an
// edit, a reset) also means new raw times, so it reads them again.
const { runs } = useAllRuns(eventId, { onError: onStreamError, onSync: () => loadEntries() });
/** Runs back in the queue (after a reset finish): their old finish still names them. */
const queued = ref(/** @type {import('../../runPages.js').ListRun[]} */ ([]));
const runsById = computed(
  () => new Map([...queued.value, ...runs.value].map((r) => [r.id, r])),
);

const text = ref('');
const show = ref(/** @type {import('../../rawTimes.js').RawShow} */ ('all'));
const source = ref('');
const sort = ref(/** @type {import('../../rawTimes.js').RawSort} */ ({ key: 'at', dir: 'desc' }));

const base = computed(() => `/c/${route.params.clubShort}/events/${route.params.id}`);
const rows = computed(() => rawRows(items.value, runsById.value, entries.value));
const counts = computed(() => showCounts(rows.value));
const chips = computed(() => showOptions(counts.value, show.value));
const sources = computed(() => sourceOptions(rows.value));
const shown = computed(() =>
  sortRawRows(
    filterRawRows(rows.value, { text: text.value, show: show.value, source: source.value }),
    sort.value,
  ),
);
const filteredBeyondShow = computed(() => text.value.trim() !== '' || source.value !== '');
const filtered = computed(() => text.value.trim() !== '' || show.value !== 'all' || source.value !== '');

/** @type {{ key: RawSortKey, label: string, class?: string }[]} */
const COLUMNS = [
  { key: 'at', label: 'Received', class: 'at' },
  { key: 'car', label: 'Car', class: 'car-col' },
  { key: 'time', label: 'Time', class: 'num' },
  { key: 'run', label: 'Run', class: 'run-col' },
];

/** @param {RawSortKey} key */
const ariaSort = (key) =>
  sort.value.key !== key ? 'none' : sort.value.dir === 'asc' ? 'ascending' : 'descending';

/** @param {RawSortKey} key */
const sortIcon = (key) =>
  sort.value.key !== key ? ArrowUpDown : sort.value.dir === 'asc' ? ArrowUp : ArrowDown;

/** @param {number} at */
const clock = (at) =>
  new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });

/** Just the finishes with no run: other filters would hide them (they have no driver). */
function showUnused() {
  text.value = '';
  source.value = '';
  show.value = 'unused';
}

function clearFilters() {
  text.value = '';
  show.value = 'all';
  source.value = '';
}

async function read() {
  const current = event.value;
  if (!current) return;
  const mine = loadCount;
  try {
    const [{ items: got }, waiting] = await Promise.all([
      timingApi.listTimerEvents(current.id),
      timingApi.listRuns(current.id, { status: 'Q', limit: 1000 }),
    ]);
    if (mine !== loadCount) return;
    items.value = got;
    queued.value = /** @type {import('../../runPages.js').ListRun[]} */ (waiting.items);
  } catch (err) {
    if (mine === loadCount) error.value = err instanceof Error ? err.message : String(err);
  }
}

/** Many messages can come at once (a finish changes runs and the course); read once. */
function readSoon() {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(read, 300);
}

async function loadEntries() {
  const current = event.value;
  if (!current) return;
  const mine = loadCount;
  try {
    const { items: got } = await participantsApi.listParticipants(current.id);
    if (mine === loadCount) entries.value = new Map(got.map((p) => [p.id, p]));
  } catch (err) {
    if (mine === loadCount) error.value = err instanceof Error ? err.message : String(err);
  }
}

async function load() {
  const mine = ++loadCount;
  leaveChrono?.();
  leaveChrono = null;
  loading.value = true;
  error.value = '';
  event.value = null;
  items.value = [];
  try {
    await clubs.load();
    const { event: got } = await eventsApi.getEvent(Number(route.params.id));
    if (mine !== loadCount || got.clubId !== club.value?.id) return;
    event.value = got;
    await Promise.all([read(), loadEntries()]);
    if (mine !== loadCount) return;
    leaveChrono = joinStream(got.id, 'chrono', EVENTS.CHRONO_STATE, CHRONO_MESSAGES, {
      onInit: readSoon,
      onMessage: readSoon,
      onError: onStreamError,
    });
  } catch (err) {
    if (mine === loadCount) error.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (mine === loadCount) loading.value = false;
  }
}

watch(runs, (list) => {
  readSoon();
  // A run by a driver this page doesn't know yet (an unknown car, a new entry).
  if (list.some((r) => !entries.value.has(r.participantId))) loadEntries();
});

// Edits to a driver's name, number or class come on other streams: read the drivers again every
// 30 s while the page is open, as All runs does.
/** @type {ReturnType<typeof setInterval> | null} */
let entriesTimer = null;
onMounted(() => {
  load();
  entriesTimer = setInterval(loadEntries, 30_000);
});
onBeforeUnmount(() => {
  loadCount++;
  if (entriesTimer) clearInterval(entriesTimer);
  leaveChrono?.();
  if (refreshTimer) clearTimeout(refreshTimer);
});
watch(() => route.params.id, load);
</script>

<template>
  <section class="stack raw-page console-fill">
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <PageHeader
        title="Raw times"
        :back="base"
        :back-label="event.name"
        description="Every time and button press, as it came in. Use it to find a missed, extra or deleted time."
      />

      <div v-if="counts.unused > 0" class="unused-note" data-testid="unused-count">
        <TriangleAlert :size="18" aria-hidden="true" />
        <p>
          <strong>{{ counts.unused }} finish {{ counts.unused === 1 ? 'time has' : 'times have' }} no run</strong>:
          no car was queued, or the run was deleted since. Check whether a car is missing a time.
        </p>
        <button v-if="show !== 'unused' || filteredBeyondShow" class="btn" type="button" @click="showUnused">
          Show {{ counts.unused === 1 ? 'it' : 'them' }}
        </button>
      </div>

      <div class="tools">
        <div class="tools-search"><SearchField v-model="text" label="Car, driver, time or run" placeholder="Car, driver, time (58.7) or run 12" data-testid="raw-search" /></div>
        <FilterChips v-model="show" label="Show" :options="chips" />
        <SelectField v-if="sources.length > 2" v-model="source" class="tools-source" label="From" :options="sources" />
      </div>

      <div class="table-wrap">
        <table class="raw" data-testid="raw-times">
          <thead>
            <tr>
              <template v-for="c in COLUMNS" :key="c.key">
                <th v-if="c.key === 'car'" scope="col">What</th>
                <th scope="col" :class="c.class" :aria-sort="ariaSort(c.key)">
                  <button class="sort" type="button" @click="sort = nextSort(sort, c.key)">
                    {{ c.label }}
                    <component :is="sortIcon(c.key)" :size="14" aria-hidden="true" />
                  </button>
                </th>
              </template>
              <th scope="col" class="from-col">From</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in shown" :key="r.id" :class="[`kind-${r.group}`, { unused: r.unused }]" :data-kind="r.kind">
              <td class="at">{{ clock(r.at) }}</td>
              <td class="what">
                <span class="kind">{{ r.kindLabel }}</span>
                <span class="from-under muted">{{ r.sourceLabel }}</span>
              </td>
              <td class="car-col">
                <template v-if="r.entry">
                  <strong>#{{ r.entry.carNumber }}</strong>
                  <span class="name">{{ r.entry.firstName }} {{ r.entry.lastName }}</span>
                  <span class="muted class-name">· {{ r.entry.className }}</span>
                </template>
                <span v-else-if="r.unused" class="tag-warn">No run</span>
                <span v-else-if="r.runId !== null" class="muted">Run not found</span>
                <RouterLink v-if="r.runId !== null" class="run-under" :to="`${base}/runs/${r.runId}`">
                  {{ r.runNumber !== null ? `Run ${r.runNumber}` : 'Run' }}
                </RouterLink>
              </td>
              <td class="num time">{{ r.timeText }}</td>
              <td class="run-col">
                <RouterLink v-if="r.runId !== null" :to="`${base}/runs/${r.runId}`">
                  {{ r.runNumber !== null ? `Run ${r.runNumber}` : 'Run' }}
                </RouterLink>
              </td>
              <td class="from-col">{{ r.sourceLabel }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="items.length === 0" class="muted empty">Nothing received yet. Starts and finishes show here as they come in.</p>
        <p v-else-if="shown.length === 0" class="muted empty">
          Nothing matches.
          <button class="btn" type="button" @click="clearFilters">Show everything</button>
        </p>
      </div>
      <p v-if="filtered && shown.length > 0" class="muted shown-count" data-testid="raw-shown">Showing {{ shown.length }} of {{ items.length }}.</p>
    </template>
  </section>
</template>

<style scoped>
/* UI redesign step 10: from a tablet up the page fits the window and only the list scrolls, under
   a header row that stays in view. */
.table-wrap {
  position: relative;
}
@media (min-width: 40rem) {
  .raw-page {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }
  .table-wrap {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
}
.unused-note {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  align-items: center;
  padding: var(--space-2) var(--space-3);
  border: var(--border-width) solid var(--color-warn);
  border-radius: var(--radius-2);
  background: var(--color-warn-soft);
}
.unused-note > svg {
  flex: none;
  color: var(--color-warn);
}
.unused-note p {
  flex: 1 1 16rem;
  margin: 0;
}
.tools {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  align-items: center;
}
.tools-search {
  flex: 1 1 16rem;
  max-width: 28rem;
}
.tools-source {
  flex: 0 1 12rem;
}
.raw {
  width: 100%;
  /* Short columns read better close together than spread across a laptop. */
  max-width: 64rem;
  border-collapse: collapse;
}
.raw th,
.raw td {
  padding: var(--space-1) var(--space-3) var(--space-1) 0;
  border-bottom: var(--border-width) solid var(--color-border-subtle);
  text-align: left;
  vertical-align: baseline;
}
.raw thead th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--color-bg);
  color: var(--color-text-muted);
  font-size: var(--font-size-1);
  font-weight: 600;
}
.raw td {
  padding-block: var(--space-2);
}
/* Header buttons look like the header text, with an arrow that says how the list is sorted. */
.sort {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  min-height: 2rem;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
th[aria-sort='ascending'] .sort,
th[aria-sort='descending'] .sort {
  color: var(--color-text);
}
.raw .at {
  width: 1%;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.raw .num {
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.raw th.num .sort {
  flex-direction: row-reverse;
}
.raw .time {
  font-weight: 600;
}
.kind {
  font-weight: 600;
}
.name,
.class-name {
  margin-left: var(--space-1);
}
/* Starts are the quiet half of the list; finishes and fixes stand out. */
.kind-start .kind,
.kind-split .kind {
  font-weight: 400;
  color: var(--color-text-muted);
}
.kind-fix .kind {
  color: var(--color-accent);
}
.from-under,
.run-under {
  display: none;
}
.tag-warn {
  display: inline-block;
  padding: 0 var(--space-2);
  border: var(--border-width) solid var(--color-warn);
  border-radius: var(--radius-pill);
  color: var(--color-warn);
  font-size: var(--font-size-1);
  font-weight: 600;
}
.unused td {
  background: var(--color-warn-soft);
}
.empty {
  padding-block: var(--space-4);
}
.shown-count {
  font-size: var(--font-size-1);
}
/* A phone: the source goes under what it was and the run under the car, so four columns fit
   without scrolling sideways. */
@media (max-width: 39.99rem) {
  .from-col,
  .run-col,
  .class-name {
    display: none;
  }
  .from-under,
  .run-under {
    display: block;
    font-size: var(--font-size-1);
  }
  .raw th,
  .raw td {
    padding-right: var(--space-2);
  }
  .raw .car-col {
    overflow-wrap: anywhere;
  }
}
</style>
