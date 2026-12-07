<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- Worker check-in (phase-03 P3.7, rm's workercheckin): for a session and run group, the club's
     stations with who works each. Tap a station to add a driver; tap a worker to mark them here or
     remove them. Changes from other phones arrive live. -->
<script setup>
import { Plus, Search, Trash2 } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import * as workersApi from '../../api/workers.js';
import AppDialog from '../../components/AppDialog.vue';
import EmptyState from '../../components/EmptyState.vue';
import PageHeader from '../../components/PageHeader.vue';
import SelectField from '../../components/SelectField.vue';
import { useEventEntries } from '../../composables/useEventEntries.js';
import { searchEntries } from '../../registration.js';
import { useConfirmStore } from '../../stores/confirm.js';
import { useToastsStore } from '../../stores/toasts.js';
import { stationBoard } from '../../workers.js';

/** @typedef {import('../../api/workers.js').WorkerCheckin} WorkerCheckin */

const confirm = useConfirmStore();
const toasts = useToastsStore();
const { club, event, items, workers, stations, loading, error, applyWorkerResult } =
  useEventEntries({ withWorkers: true });

// The session and run group being checked in; they start at what is on course now.
const session = ref('1');
const runGroupId = ref('');
watch(
  () => event.value?.id,
  () => {
    if (!event.value) return;
    session.value = String(event.value.currentSession);
    runGroupId.value =
      event.value.currentRunGroupId === null ? '' : String(event.value.currentRunGroupId);
  },
  { immediate: true },
);
const sessionOptions = computed(() =>
  Array.from({ length: event.value?.sessions ?? 1 }, (_, i) => ({
    value: String(i + 1),
    label: `Session ${i + 1}`,
  })),
);
const runGroups = computed(() => event.value?.runGroups ?? []);
const groupById = computed(() => new Map(runGroups.value.map((g) => [g.id, g])));
const groupOptions = computed(() => [
  { value: '', label: 'No run group' },
  ...runGroups.value.map((g) => ({ value: String(g.id), label: g.name })),
]);

const board = computed(() => stationBoard(stations.value, workers.value, Number(session.value)));
const summary = computed(() => {
  const inSession = workers.value.filter((w) => w.session === Number(session.value));
  const here = inSession.filter((w) => w.checkedIn).length;
  return `${here} checked in · ${inSession.length - here} assigned, session ${session.value}`;
});

// Adding a worker to a station
const pickOpen = ref(false);
const pickStation = ref('');
const pickText = ref('');
const busy = ref(false);
const candidates = computed(() => searchEntries(items.value, pickText.value).slice(0, 30));
/** Where each driver already works in this session and run group, to show beside their name. */
const placed = computed(() => {
  const group = runGroupId.value === '' ? null : Number(runGroupId.value);
  return new Map(
    workers.value
      .filter((w) => w.session === Number(session.value) && w.runGroupId === group)
      .map((w) => [w.participantId, w.station]),
  );
});

/** @param {string} station */
function openPick(station) {
  pickStation.value = station;
  pickText.value = '';
  pickOpen.value = true;
}

/** @param {import('../../api/participants.js').Participant} entry */
async function add(entry) {
  const current = event.value;
  if (!current || busy.value) return;
  busy.value = true;
  try {
    const result = await workersApi.addWorkerCheckin(current.id, {
      participantId: entry.id,
      station: pickStation.value,
      session: Number(session.value),
      runGroupId: runGroupId.value === '' ? null : Number(runGroupId.value),
    });
    applyWorkerResult(result, current.id);
    pickOpen.value = false;
    toasts.success(`${result.checkin.name} checked in at ${result.checkin.station}`);
  } catch (err) {
    toasts.error(err);
  } finally {
    busy.value = false;
  }
}

/** @param {WorkerCheckin} worker */
async function toggle(worker) {
  try {
    applyWorkerResult(
      await workersApi.setWorkerCheckedIn(worker.id, !worker.checkedIn),
      worker.eventId,
    );
  } catch (err) {
    toasts.error(err);
  }
}

/** @param {WorkerCheckin} worker */
async function remove(worker) {
  const ok = await confirm.ask({
    title: 'Remove this check-in?',
    message: `${worker.name} will be taken off ${worker.station} in session ${worker.session}.`,
    confirmLabel: 'Remove',
    danger: true,
  });
  if (!ok) return;
  try {
    applyWorkerResult(await workersApi.removeWorkerCheckin(worker.id), worker.eventId);
  } catch (err) {
    toasts.error(err);
  }
}
</script>

<template>
  <section class="stack">
    <p v-if="club && event"><RouterLink :to="`/c/${club.shortName}/events/${event.id}`">← {{ event.name }}</RouterLink></p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <PageHeader title="Worker check-in" :description="summary" />

      <div class="pickers">
        <SelectField v-model="session" label="Session" :options="sessionOptions" />
        <SelectField v-model="runGroupId" label="Run group" :options="groupOptions" />
      </div>

      <ul class="board" data-testid="stations">
        <li v-for="row in board" :key="row.station" class="station" :data-station="row.station">
          <div class="station-head">
            <h2>{{ row.station }}</h2>
            <button
              v-if="stations.includes(row.station)"
              class="icon-btn"
              type="button"
              :aria-label="`Add a worker to ${row.station}`"
              @click="openPick(row.station)"
            >
              <Plus :size="20" aria-hidden="true" />
            </button>
          </div>
          <p v-if="row.workers.length === 0" class="muted small">Nobody yet</p>
          <ul v-else class="workers">
            <li v-for="worker in row.workers" :key="worker.id" :class="{ here: worker.checkedIn }">
              <span
                class="dot"
                :style="{ background: groupById.get(worker.runGroupId ?? -1)?.color ?? 'transparent' }"
                aria-hidden="true"
              />
              <span class="name">
                {{ worker.name }}
                <span class="muted small group-name">{{ groupById.get(worker.runGroupId ?? -1)?.name ?? 'No run group' }}</span>
              </span>
              <button
                class="btn"
                type="button"
                :aria-pressed="worker.checkedIn"
                :aria-label="`${worker.name}, ${groupById.get(worker.runGroupId ?? -1)?.name ?? 'no run group'}, ${worker.checkedIn ? 'checked in' : 'assigned'}, tap to change`"
                @click="toggle(worker)"
              >
                {{ worker.checkedIn ? 'Here' : 'Assigned' }}
              </button>
              <button class="icon-btn" type="button" :aria-label="`Remove ${worker.name} from ${row.station}`" @click="remove(worker)">
                <Trash2 :size="18" aria-hidden="true" />
              </button>
            </li>
          </ul>
        </li>
      </ul>

      <AppDialog v-model:open="pickOpen" :title="`Add to ${pickStation}`">
        <div class="stack">
          <label class="search">
            <Search :size="18" aria-hidden="true" />
            <span class="visually-hidden">Find a driver</span>
            <input v-model="pickText" type="search" placeholder="Car number or name" autocomplete="off" />
          </label>
          <p v-if="items.length === 0" class="muted">No drivers registered yet.</p>
          <ul v-else class="candidates" data-testid="worker-candidates">
            <li v-for="entry in candidates" :key="entry.id">
              <button class="candidate" type="button" :disabled="busy" @click="add(entry)">
                <strong>{{ entry.carNumber }}</strong>
                <span>{{ entry.lastName }}, {{ entry.firstName }}</span>
                <span v-if="placed.get(entry.id)" class="muted small">On {{ placed.get(entry.id) }}</span>
              </button>
            </li>
          </ul>
          <div class="form-actions">
            <button class="btn" type="button" @click="pickOpen = false">Close</button>
          </div>
        </div>
      </AppDialog>
    </template>
  </section>
</template>

<style scoped>
.pickers {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
}
.board {
  display: grid;
  gap: var(--space-2);
  grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr));
  padding: 0;
  margin: 0;
  list-style: none;
}
.station {
  padding: var(--space-2);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-2);
  background: var(--color-surface);
}
.station-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.station-head h2 {
  margin: 0;
  font-size: var(--font-size-3);
}
.workers {
  display: grid;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}
.workers li {
  display: flex;
  gap: var(--space-2);
  align-items: center;
}
.workers .name {
  flex: 1;
}
.group-name {
  display: block;
  font-weight: 400;
}
.workers li.here .name {
  font-weight: 600;
}
.dot {
  display: inline-block;
  flex: none;
  width: 0.8em;
  height: 0.8em;
  border: var(--border-width) solid var(--color-border);
  border-radius: 50%;
}
.small {
  font-size: var(--font-size-1);
}
.search {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  padding: 0 var(--space-3);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  background: var(--color-surface);
}
.search input {
  flex: 1;
  min-width: 0;
  min-height: var(--tap-target);
  border: 0;
  background: transparent;
  color: var(--color-text);
  font: inherit;
}
.candidates {
  display: grid;
  gap: var(--space-1);
  max-height: 50vh;
  padding: 0;
  margin: 0;
  overflow-y: auto;
  list-style: none;
}
.candidate {
  display: flex;
  gap: var(--space-3);
  align-items: center;
  width: 100%;
  min-height: var(--tap-target);
  padding: var(--space-1) var(--space-2);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
</style>
