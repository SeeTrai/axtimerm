<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- All runs (phase-04b P4B.8; replaces rm's runs page): every finished run of the event, newest
     first, live. Anyone can open it. Filter by driver, car number, class or run group; a run opens
     its detail page. -->
<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import * as eventsApi from '../../api/events.js';
import * as participantsApi from '../../api/participants.js';
import EmptyState from '../../components/EmptyState.vue';
import PageHeader from '../../components/PageHeader.vue';
import SearchField from '../../components/SearchField.vue';
import SelectField from '../../components/SelectField.vue';
import { useAllRuns } from '../../composables/useAllRuns.js';
import { filterRuns, resultText } from '../../runPages.js';
import { useClubsStore } from '../../stores/clubs.js';
import { formatMs } from '../../timeKeeper.js';

/** @typedef {import('../../runPages.js').Entry} Entry */

const route = useRoute();
const clubs = useClubsStore();
const club = computed(() => clubs.byShort(String(route.params.clubShort)));
const loading = ref(true);
const error = ref('');
/** @type {import('vue').Ref<import('../../api/events.js').Event | null>} */
const event = ref(null);
const entries = ref(/** @type {Map<number, Entry>} */ (new Map()));
const eventId = computed(() => event.value?.id ?? null);
let loadCount = 0;

const { runs, loading: loadingRuns } = useAllRuns(eventId, {
  onError: (code) => {
    error.value = code === 'forbidden' ? 'You can’t see this event’s runs.' : code;
  },
  // Drivers' classes and numbers change at registration: read them again on each resync, and
  // every 30 s while the page is open.
  onSync: () => loadEntries(),
});

const text = ref('');
const runGroup = ref('');
const className = ref('');
const groupById = computed(() => new Map((event.value?.runGroups ?? []).map((g) => [g.id, g])));
const groupOptions = computed(() => [
  { value: '', label: 'All run groups' },
  ...(event.value?.runGroups ?? []).map((g) => ({ value: String(g.id), label: g.name })),
]);
const classOptions = computed(() => [
  { value: '', label: 'All classes' },
  ...[...new Set([...entries.value.values()].map((e) => e.className))]
    .filter(Boolean)
    .sort()
    .map((c) => ({ value: c, label: c })),
]);
const shown = computed(() =>
  filterRuns(runs.value, entries.value, {
    text: text.value,
    runGroupId: runGroup.value ? Number(runGroup.value) : null,
    className: className.value,
  }),
);

async function loadEntries() {
  const current = event.value;
  if (!current) return;
  const mine = loadCount;
  try {
    const { items } = await participantsApi.listParticipants(current.id);
    if (mine === loadCount) entries.value = new Map(items.map((p) => [p.id, p]));
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  }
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
    await loadEntries();
  } catch (err) {
    if (mine === loadCount) error.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (mine === loadCount) loading.value = false;
  }
}

// A run by a driver this page doesn't know yet (an unknown car, a new entry).
watch(runs, (list) => {
  if (list.some((r) => !entries.value.has(r.participantId))) loadEntries();
});

/** @type {ReturnType<typeof setInterval> | null} */
let entriesTimer = null;
onMounted(() => {
  load();
  entriesTimer = setInterval(loadEntries, 30_000);
});
onBeforeUnmount(() => {
  loadCount++;
  if (entriesTimer) clearInterval(entriesTimer);
});
watch(() => route.params.id, load);

/** @param {number} participantId */
const entryOf = (participantId) => entries.value.get(participantId);
</script>

<template>
  <section class="stack">
    <p v-if="club && event"><RouterLink :to="`/c/${club.shortName}/events/${event.id}`">← {{ event.name }}</RouterLink></p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <PageHeader title="Runs" :description="`${runs.length} finished runs, newest first`" />

      <div class="filters">
        <SearchField v-model="text" label="Driver, car number or class" placeholder="Driver, car number or class" />
        <SelectField v-if="(event.runGroups ?? []).length > 0" v-model="runGroup" label="Run group" :options="groupOptions" />
        <SelectField v-model="className" label="Class" :options="classOptions" />
      </div>

      <div class="table-wrap">
        <table class="runs" data-testid="run-list">
          <thead>
            <tr>
              <th scope="col">Run</th>
              <th scope="col">Driver</th>
              <th scope="col" class="num raw-col">Raw</th>
              <th scope="col" class="result-col">Result</th>
              <th scope="col" class="num">Total</th>
              <th scope="col" class="num">PAX</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in shown" :key="r.id" :data-run="r.runNumber">
              <td>
                <span class="dot" :style="{ background: groupById.get(r.runGroupId ?? -1)?.color ?? 'transparent' }" aria-hidden="true" />
                <RouterLink :to="`/c/${club?.shortName}/events/${event.id}/runs/${r.id}`">{{ r.runNumber }}</RouterLink>
              </td>
              <td class="driver">
                <strong>#{{ entryOf(r.participantId)?.carNumber ?? '?' }}</strong>
                {{ entryOf(r.participantId)?.firstName }} {{ entryOf(r.participantId)?.lastName }}
                <span class="muted">· {{ entryOf(r.participantId)?.className }} · run {{ r.driverRunNumber }}<template v-if="groupById.get(r.runGroupId ?? -1)"> · {{ groupById.get(r.runGroupId ?? -1)?.name }}</template></span>
              </td>
              <td class="num raw-col">{{ formatMs(r.rawMs) }}</td>
              <td class="result-col" :class="{ penalty: r.penalty !== '' }">{{ resultText(r) }}</td>
              <td class="num total" :data-result="resultText(r) || null">{{ r.penalty ? '—' : formatMs(r.totalMs) }}</td>
              <td class="num">{{ r.penalty ? '—' : formatMs(r.paxMs) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="loadingRuns" class="muted">Loading every run…</p>
      <p v-else-if="shown.length === 0" class="muted">{{ runs.length === 0 ? 'No runs finished yet.' : 'No runs match.' }}</p>
    </template>
  </section>
</template>

<style scoped>
.filters {
  display: grid;
  gap: var(--space-2);
  grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
  align-items: end;
}
.table-wrap {
  position: relative;
}
/* UI redesign step 10: the header row stays in view while the page scrolls, so the table never
   scrolls sideways (a scroller would hold the header in place). On a phone it fits by leaving out
   the raw time (the total already says it), moving the result (cones, DNF) under the total, and
   tighter cells. */
@media (max-width: 39.99rem) {
  .raw-col,
  .result-col {
    display: none;
  }
  /* The result under the total, drawn by CSS so the cell's text (and the result column on wider
     screens) stay as they are. */
  .runs .total[data-result]::after {
    display: block;
    content: attr(data-result);
  }
  .runs td.num {
    font-size: var(--font-size-1);
  }
  /* A long name may break anywhere rather than push the times off a narrow phone. */
  .runs .driver {
    overflow-wrap: anywhere;
  }
  .runs th,
  .runs td {
    padding-inline: var(--space-1);
  }
}
.runs thead th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--color-bg);
  color: var(--color-text-muted);
  font-size: var(--font-size-1);
  font-weight: 600;
}
.runs tbody tr:hover {
  background: var(--color-surface-2);
}
.runs {
  width: 100%;
  border-collapse: collapse;
}
.runs th,
.runs td {
  padding: var(--space-1) var(--space-2);
  border-bottom: var(--border-width) solid var(--color-border-subtle);
  text-align: left;
  vertical-align: top;
}
.runs .num {
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.penalty {
  color: var(--color-danger);
  font-weight: 600;
}
.dot {
  display: inline-block;
  width: 0.75rem;
  height: 0.75rem;
  margin-right: var(--space-1);
  border-radius: 50%;
}
</style>
