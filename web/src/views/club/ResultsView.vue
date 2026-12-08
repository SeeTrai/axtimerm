<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!--
  Live results (phase 6, P6.2; replaces rm's liveresults, newlr.html and Results.html). Public:
  drivers open it on their phones on the event Wi-Fi. Tabs for class (default), PAX, overall and
  run group, TTOD cards, search, and each driver opens to show every run. Updates arrive live
  from the results and runs streams; a dropped connection shows a banner and catches up by itself.
-->
<script setup>
import { Download, Search } from '@lucide/vue';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import * as eventsApi from '../../api/events.js';
import ClassPicker from '../../components/ClassPicker.vue';
import EmptyState from '../../components/EmptyState.vue';
import PageHeader from '../../components/PageHeader.vue';
import ResultsTable from '../../components/ResultsTable.vue';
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
  <section class="stack results-page">
    <p v-if="club && event"><RouterLink :to="`/c/${club.shortName}/events/${event.id}`">← {{ event.name }}</RouterLink></p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <PageHeader title="Results" :description="`${event.name} · ${event.date}`">
        <template v-if="canInstall" #actions>
          <button class="btn" type="button" @click="install"><Download :size="18" aria-hidden="true" /> Install app</button>
        </template>
      </PageHeader>
      <p v-if="status !== 'connected'" class="alert" role="status" data-testid="reconnecting">
        Reconnecting… the results below may be behind and will catch up by themselves.
      </p>
      <p class="muted small" data-testid="updated" aria-live="off">{{ runs.length }} {{ runs.length === 1 ? 'run' : 'runs' }} · {{ updated }}</p>

      <div v-if="cards.length > 0" class="ttod" data-testid="ttod">
        <TtodCard v-for="card in cards" :key="card.key" :card="card" />
      </div>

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
          @toggle="toggle"
          @star="star"
        />
      </section>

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

      <label class="search">
        <Search :size="18" aria-hidden="true" />
        <span class="visually-hidden">Find a driver: car number, name or class</span>
        <input v-model="text" type="search" placeholder="Car number, name or class" autocomplete="off" data-testid="results-search" />
      </label>

      <div id="results-panel" role="tabpanel" :aria-labelledby="`tab-${tab}`">
        <p v-if="!loaded" class="muted">Loading results…</p>
        <EmptyState v-else-if="items.length === 0" title="No drivers yet" text="Results appear here as soon as drivers are registered." />
        <p v-else-if="found.length === 0" class="muted">No driver matches “{{ text }}”.</p>

        <template v-else-if="tab === 'class' || tab === 'group'">
          <ClassPicker v-if="tab === 'class'" v-model="pickedClass" :classes="allClasses" />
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
          @toggle="toggle"
          @star="star"
        />
      </div>
    </template>
  </section>
</template>

<style scoped>
.results-page {
  max-width: 48rem;
}
.ttod {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr));
  gap: var(--space-2);
}
.small-heading {
  margin: 0 0 var(--space-2);
  font-size: var(--font-size-2);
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
.search {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.search input {
  flex: 1;
  min-height: var(--tap-target);
}
.group-title {
  margin: var(--space-4) 0 var(--space-1);
  font-size: var(--font-size-3);
}
</style>
