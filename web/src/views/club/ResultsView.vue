<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!--
  Live results (phase 6, P6.2; replaces rm's liveresults, newlr.html and Results.html). Public:
  drivers open it on their phones on the event Wi-Fi. Tabs for class (default), PAX, overall and
  run group, TTOD cards, search, and each driver opens to show every run. Updates arrive live
  from the results and runs streams; a dropped connection shows a banner and catches up by itself.
-->
<script setup>
import { Download } from '@lucide/vue';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import * as eventsApi from '../../api/events.js';
import ClassPicker from '../../components/ClassPicker.vue';
import EmptyState from '../../components/EmptyState.vue';
import ResultsTable from '../../components/ResultsTable.vue';
import SearchField from '../../components/SearchField.vue';
import TtodCard from '../../components/TtodCard.vue';
import { useAllRuns } from '../../composables/useAllRuns.js';
import { useEventResults } from '../../composables/useEventResults.js';
import { useInstallPrompt } from '../../composables/useInstallPrompt.js';
import { useSeasonRanks } from '../../composables/useSeasonRanks.js';
import { useConnectionStatus } from '../../realtime/socket.js';
import {
  classGroups,
  loadStarred,
  overallOrder,
  paxOrder,
  RESULT_TABS,
  runGroupGroups,
  runsByDriver,
  searchResults,
  starredTables,
  statCards,
  tabOf,
  toggleStarred,
  updatedText,
} from '../../results.js';
import { useClubsStore } from '../../stores/clubs.js';

const route = useRoute();
const router = useRouter();
const clubs = useClubsStore();
const club = computed(() => clubs.byShort(String(route.params.clubShort)));
const loading = ref(true);
const error = ref('');
/** @type {import('vue').Ref<import('../../api/events.js').Event | null>} */
const event = ref(null);
const eventId = computed(() => event.value?.id ?? null);
let loadCount = 0;

/** @param {string} code */
const showError = (code) => {
  error.value = code === 'forbidden' ? 'You can’t see this event’s results.' : code;
};
const { items, stats, loaded, updatedAt, snapshotAt } = useEventResults(eventId, {
  onError: showError,
});
const { canInstall, install } = useInstallPrompt();
const { runs } = useAllRuns(eventId, { onError: showError });
const { ranks: seasonRanks, refresh: refreshSeasonRanks } = useSeasonRanks(eventId);
const { status } = useConnectionStatus();

const tab = computed({
  get: () => tabOf(route.query.tab),
  set: (value) => router.replace({ query: { ...route.query, tab: value === 'class' ? undefined : value } }),
});
const text = ref('');
const pickedClass = ref('');
const storage = typeof localStorage === 'undefined' ? null : localStorage;
const starred = ref(loadStarred(storage));
/** @type {import('vue').Ref<Set<number>>} */
const open = ref(new Set());

const runGroups = computed(() => new Map((event.value?.runGroups ?? []).map((g) => [g.id, g])));
const driverRuns = computed(() => runsByDriver(/** @type {any} */ (runs.value)));
const found = computed(() => searchResults(items.value, text.value));
const cards = computed(() => statCards(stats.value, items.value));
const allClasses = computed(() => classGroups(items.value).map((g) => g.key));
const groups = computed(() => {
  switch (tab.value) {
    case 'class':
      return classGroups(found.value).filter((g) => !pickedClass.value || g.key === pickedClass.value);
    case 'group':
      return runGroupGroups(found.value, event.value?.runGroups ?? []);
    default:
      return [];
  }
});
const flat = computed(() => (tab.value === 'pax' ? paxOrder(found.value) : overallOrder(found.value)));
const starredLists = computed(() => starredTables(items.value, starred.value, tab.value));

// "Updated 3 s ago", ticking.
const now = ref(Date.now());
const updated = computed(() => updatedText(updatedAt.value, now.value));

/** A run opens its detail page (splits, cones by station, places after it). */
/** @param {{ id: number }} r */
const runHref = (r) => `/c/${club.value?.shortName}/events/${event.value?.id}/runs/${r.id}`;

/** @param {number} id */
function toggle(id) {
  const next = new Set(open.value);
  if (next.has(id)) next.delete(id);
  else {
    next.add(id);
    refreshSeasonRanks();
  }
  open.value = next;
}
/** @param {string} carNumber */
function star(carNumber) {
  starred.value = toggleStarred(starred.value, carNumber, storage);
}

async function load() {
  const mine = ++loadCount;
  loading.value = true;
  error.value = '';
  event.value = null;
  try {
    await clubs.load();
    const { event: got } = await eventsApi.getEvent(Number(route.params.id));
    if (mine !== loadCount || got.clubId !== club.value?.id) return;
    event.value = got;
  } catch (err) {
    if (mine === loadCount) error.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (mine === loadCount) loading.value = false;
  }
}

/**
 * Run groups come with the event, not the results stream, so fetch them again quietly whenever a
 * fresh results snapshot arrives (a reconnect, or a registration change that may have moved
 * drivers into a new group) and when a driver shows up in a group this page doesn't know.
 */
async function refreshRunGroups() {
  const id = eventId.value;
  if (id === null) return;
  const mine = loadCount;
  try {
    const { event: got } = await eventsApi.getEvent(id);
    if (mine === loadCount && event.value?.id === got.id) {
      event.value = { ...event.value, runGroups: got.runGroups };
    }
  } catch {
    // Keep the groups we have; the next snapshot tries again.
  }
}
watch(snapshotAt, (at, before) => {
  if (at !== null && before !== null) refreshRunGroups();
});
watch(
  () => items.value.some((p) => p.runGroupId !== null && !runGroups.value.has(p.runGroupId)),
  (unknown) => {
    if (unknown && event.value) refreshRunGroups();
  },
);

/** @type {ReturnType<typeof setInterval> | null} */
let ticker = null;
onMounted(() => {
  load();
  ticker = setInterval(() => {
    now.value = Date.now();
  }, 1000);
});
onBeforeUnmount(() => {
  loadCount++;
  if (ticker) clearInterval(ticker);
});
watch(() => route.params.id, load);
</script>

<template>
  <section class="results-page">
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <header class="res-head">
        <div>
          <div class="res-title">
            <RouterLink v-if="club" class="res-back" :to="`/c/${club.shortName}/events/${event.id}`">← {{ event.name }}</RouterLink>
            <span v-if="club" class="res-sep" aria-hidden="true">/</span>
            <h1>Results</h1>
          </div>
          <p class="muted">
            {{ event.date }} ·
            <span data-testid="updated" aria-live="off">{{ runs.length }} {{ runs.length === 1 ? 'run' : 'runs' }} · {{ updated }}</span>
          </p>
        </div>
        <button v-if="canInstall" class="btn" type="button" @click="install"><Download :size="18" aria-hidden="true" /> Install app</button>
      </header>
      <p v-if="status !== 'connected'" class="alert" role="status" data-testid="reconnecting">
        Reconnecting… the results below may be behind and will catch up by themselves.
      </p>

      <div class="res-grid">
        <aside v-if="cards.length > 0" class="res-side" aria-label="Top times">
          <div class="ttod" data-testid="ttod">
            <TtodCard v-for="card in cards" :key="card.key" :card="card" />
          </div>
        </aside>

        <div class="res-main">
          <section v-if="starredLists.length > 0" class="card" aria-labelledby="starred-title" data-testid="starred">
            <h2 id="starred-title" class="small-heading">Starred <span class="muted small">· {{ RESULT_TABS.find((t) => t.key === tab)?.label }} places</span></h2>
            <ResultsTable
              v-for="list in starredLists"
              :key="list.key"
              :drivers="list.drivers"
              :rank="list.rank"
              :runs="driverRuns"
              :run-groups="runGroups"
              :starred="starred"
              :open="open"
              label="Starred drivers"
              :run-href="runHref"
              :season-ranks="seasonRanks"
              inline-runs
              @toggle="toggle"
              @star="star"
            />
          </section>

          <!-- Tabs, search and classes stay at the top while the list scrolls. -->
          <div class="res-tools">
            <div class="tabs" role="tablist" aria-label="Results by">
              <button
                v-for="t in RESULT_TABS"
                :id="`tab-${t.key}`"
                :key="t.key"
                type="button"
                role="tab"
                class="tab"
                :aria-selected="tab === t.key"
                aria-controls="results-panel"
                @click="tab = t.key"
              >{{ t.label }}</button>
            </div>
            <SearchField v-model="text" label="Find a driver: car number, name or class" placeholder="Car number, name or class" data-testid="results-search" />
            <ClassPicker v-if="tab === 'class' && loaded && found.length > 0" v-model="pickedClass" :classes="allClasses" />
          </div>

          <div id="results-panel" role="tabpanel" :aria-labelledby="`tab-${tab}`">
            <p v-if="!loaded" class="muted">Loading results…</p>
            <EmptyState v-else-if="items.length === 0" title="No drivers yet" text="Results appear here as soon as drivers are registered." />
            <p v-else-if="found.length === 0" class="muted">No driver matches “{{ text }}”.</p>

            <template v-else-if="tab === 'class' || tab === 'group'">
              <section v-for="g in groups" :key="g.key" class="group" :aria-labelledby="`group-${tab}-${g.key}`">
                <h2 :id="`group-${tab}-${g.key}`" class="group-title">
                  {{ g.label }} <span class="muted small">({{ g.drivers.length }})<template v-if="g.usesPax"> · PAX times</template></span>
                </h2>
                <ResultsTable
                  :drivers="g.drivers"
                  :rank="tab === 'group' ? 'overall' : g.usesPax ? 'classPax' : 'class'"
                  :runs="driverRuns"
                  :run-groups="runGroups"
                  :starred="starred"
                  :open="open"
                  :label="`${g.label} results`"
                  :run-href="runHref"
                  :season-ranks="seasonRanks"
                  inline-runs
                  @toggle="toggle"
                  @star="star"
                />
              </section>
            </template>

            <ResultsTable
              v-else
              :drivers="flat"
              :rank="tab === 'pax' ? 'pax' : 'overall'"
              :runs="driverRuns"
              :run-groups="runGroups"
              :starred="starred"
              :open="open"
              :label="tab === 'pax' ? 'PAX results' : 'Overall results'"
              :run-href="runHref"
              :season-ranks="seasonRanks"
              inline-runs
              @toggle="toggle"
              @star="star"
            />
          </div>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.results-page {
  display: grid;
  gap: var(--space-3);
}
.res-head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  align-items: center;
  justify-content: space-between;
}
/* The way back, then the title, on one line like PageHeader's `back`. */
.res-title {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  align-items: baseline;
}
.res-head h1 {
  font-size: var(--font-size-4);
}
.res-sep {
  color: var(--color-text-muted);
}
.res-grid {
  display: grid;
  gap: var(--space-3);
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
}
.res-main {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}
/* Phones: the top times are one swipeable strip, so the results start on the first screen. */
.ttod {
  display: grid;
  grid-auto-columns: minmax(9.5rem, 42%);
  grid-auto-flow: column;
  gap: var(--space-2);
  overflow-x: auto;
  scroll-snap-type: x mandatory;
  padding-bottom: var(--space-1);
}
.ttod > * {
  scroll-snap-align: start;
}
.ttod :deep(.ttod-card) {
  padding: var(--space-2) var(--space-3);
}
.ttod :deep(.value) {
  font-size: var(--font-size-3);
}
.small-heading {
  margin: 0 0 var(--space-2);
  font-size: var(--font-size-2);
}
.res-tools {
  position: sticky;
  top: 0;
  z-index: 2;
  display: grid;
  gap: var(--space-2);
  padding: var(--space-1) 0 var(--space-2);
  background: var(--color-bg);
}
.tabs {
  display: flex;
  gap: var(--space-1);
  overflow-x: auto;
  border-bottom: var(--border-width) solid var(--color-border);
}
.tab {
  flex: none;
  min-height: var(--tap-target);
  padding: 0 var(--space-3);
  border: 0;
  border-bottom: var(--space-1) solid transparent;
  background: none;
  color: var(--color-text);
  font: inherit;
  cursor: pointer;
}
.tab[aria-selected='true'] {
  border-bottom-color: var(--color-accent);
  font-weight: bold;
}
.group-title {
  margin: var(--space-4) 0 var(--space-1);
  font-size: var(--font-size-3);
}
/* A tablet: the top times wrap into rows above the results. */
@media (min-width: 40rem) {
  .ttod {
    grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr));
    grid-auto-flow: row;
    overflow-x: visible;
  }
}
/* A laptop or TV: the results take the width and the top times sit in a column beside them. */
@media (min-width: 75rem) {
  /* Only with top times to show: before the first timed run the results keep the whole width. */
  .res-grid:has(.res-side) {
    grid-template-columns: minmax(0, 1fr) minmax(16rem, 20rem);
  }
  .res-side {
    position: sticky;
    top: var(--space-3);
    order: 2;
  }
  .ttod {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
