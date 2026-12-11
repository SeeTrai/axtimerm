<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Driver check-in (phase-03 P3.6, rm's checkin screen): find a driver by number or name, check
     them in and mark them paid with one tap, or open the check-in sheet to fix what changed since
     registration. Changes from other phones arrive live. A scanner reading the entry code on a car
     label (issue #157) opens that driver's sheet; it types into the search box from anywhere on the
     page. -->
<script setup>
import { CircleCheck, Printer } from '@lucide/vue';
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { ApiError } from '../../api/client.js';
import * as participantsApi from '../../api/participants.js';
import * as seasonsApi from '../../api/seasons.js';
import * as workersApi from '../../api/workers.js';
import AppDialog from '../../components/AppDialog.vue';
import DeskHeader from '../../components/DeskHeader.vue';
import EmptyState from '../../components/EmptyState.vue';
import FilterChips from '../../components/FilterChips.vue';
import SearchField from '../../components/SearchField.vue';
import SelectField from '../../components/SelectField.vue';
import { useEventEntries } from '../../composables/useEventEntries.js';
import { findByEntryCode, SCAN_REFUSALS } from '../../entryCodes.js';
import { labelTab } from '../../labelTab.js';
import { labelUrl } from '../../printables.js';
import { entryCarText, fromCheckinForm, searchEntries, toEntryForm } from '../../registration.js';
import { useToastsStore } from '../../stores/toasts.js';
import { stationBoard } from '../../workers.js';
import EntryForm from './event/EntryForm.vue';

/** @typedef {import('../../api/participants.js').Participant} Participant */

const toasts = useToastsStore();
const { club, event, items, workers, stations, loading, error, applyResult, applyWorkerResult } =
  useEventEntries({ withWorkers: true });

/** @type {import('vue').Ref<{ value: string, label: string }[]>} */
const classOptions = ref([]);
watch(
  () => event.value?.seasonId,
  async (seasonId) => {
    classOptions.value = [];
    if (!seasonId) return;
    try {
      const classes = await seasonsApi.listClasses(seasonId);
      if (event.value?.seasonId !== seasonId) return;
      classOptions.value = classes.items.map((/** @type {{ name: string }} */ c) => ({
        value: c.name,
        label: c.name,
      }));
    } catch (err) {
      toasts.error(err);
    }
  },
  { immediate: true },
);

const runGroups = computed(() => event.value?.runGroups ?? []);
const groupById = computed(() => new Map(runGroups.value.map((g) => [g.id, g])));

const filter = reactive({ text: '', show: 'all' });
const checkedCount = computed(() => items.value.filter((p) => p.checkedIn).length);
const showOptions = computed(() => [
  { value: 'todo', label: 'To do', count: items.value.length - checkedCount.value },
  { value: 'done', label: 'Checked in', count: checkedCount.value },
  { value: 'unpaid', label: 'Unpaid', count: items.value.filter((p) => !p.paid).length },
  { value: 'all', label: 'All', count: items.value.length },
]);
/** What a scanned entry code in the search box names, or null for an ordinary search. */
const scanned = computed(() =>
  event.value ? findByEntryCode(items.value, event.value.id, filter.text) : null,
);
const shown = computed(() => {
  // A scanned driver shows whatever the filter chips say, so a checked-in driver is found too.
  if (scanned.value) return scanned.value.kind === 'found' ? [scanned.value.entry] : [];
  return searchEntries(items.value, filter.text).filter((p) =>
    filter.show === 'todo'
      ? !p.checkedIn
      : filter.show === 'done'
        ? p.checkedIn
        : filter.show === 'unpaid'
          ? !p.paid
          : true,
  );
});

/**
 * Enter in the search box: a scanned code opens that driver's sheet, or says why it can't.
 * @param {KeyboardEvent} e
 */
function onSearchEnter(e) {
  const result = scanned.value;
  if (!result) return;
  e.preventDefault();
  filter.text = '';
  if (result.kind === 'found') openSheet(result.entry);
  else toasts.push(SCAN_REFUSALS[result.kind], { kind: 'error', timeoutMs: 6000 });
}

const SEARCH_ID = 'checkin-find';
/**
 * A scanner types wherever the focus is: a key pressed with no field or dialog in focus goes to
 * the search box, so a scan works without tapping the box first.
 * @param {KeyboardEvent} e
 */
function onKey(e) {
  if (sheetOpen.value || e.ctrlKey || e.altKey || e.metaKey || e.key.length !== 1) return;
  const target = /** @type {HTMLElement | null} */ (e.target);
  if (target?.closest('input, textarea, select, dialog, [role="dialog"]')) return;
  // Space on a focused button presses it, as usual.
  if (e.key === ' ' && target?.closest('button, a, summary')) return;
  const box = document.getElementById(SEARCH_ID);
  if (!(box instanceof HTMLInputElement)) return;
  e.preventDefault();
  filter.text += e.key;
  box.focus();
}
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));

// Entries with a toggle on its way, so a double tap doesn't send it twice.
const pending = ref(new Set());

/**
 * @param {Participant} entry
 * @param {'checkedIn' | 'paid'} field
 */
async function toggle(entry, field) {
  const key = `${entry.id}:${field}`;
  if (pending.value.has(key)) return;
  pending.value = new Set([...pending.value, key]);
  const value = !entry[field];
  try {
    const result =
      field === 'checkedIn'
        ? await participantsApi.setCheckedIn(entry.id, value)
        : await participantsApi.setPaid(entry.id, value);
    applyResult(result);
  } catch (err) {
    toasts.error(err);
  } finally {
    const next = new Set(pending.value);
    next.delete(key);
    pending.value = next;
  }
}

// The check-in sheet
const sheetOpen = ref(false);
const busy = ref(false);
const formError = ref('');
/** @type {import('vue').Ref<Record<string, string>>} */
const fields = ref({});
const draft = reactive(toEntryForm());
/** @type {import('vue').Ref<Participant | null>} */
const editing = ref(null);
/** @type {import('vue').Ref<import('../../api/members.js').MemberCar[]>} */
const savedCars = ref([]);

// Worker station at check-in (P3.7): who is already on each station in the chosen session.
const workSession = ref('1');
const workStation = ref('');
const sessionOptions = computed(() =>
  Array.from({ length: event.value?.sessions ?? 1 }, (_, i) => ({
    value: String(i + 1),
    label: `Session ${i + 1}`,
  })),
);
/** @param {string} name */
const shortName = (name) => {
  const [first, ...rest] = name.split(' ');
  return rest.length > 0 ? `${first} ${rest.join(' ').charAt(0)}.` : first;
};
const stationOptions = computed(() => [
  { value: '', label: 'No station' },
  // Only the club's current stations: a removed one still shows at worker check-in for the people
  // already on it, but the server takes no new check-ins there.
  ...stationBoard(stations.value, workers.value, Number(workSession.value))
    .filter((row) => stations.value.includes(row.station))
    .map((row) => ({
    value: row.station,
    label:
      row.workers.length > 0
        ? `${row.station} (${row.workers.map((w) => shortName(w.name)).join(', ')})`
        : row.station,
  })),
]);
/** Where the driver in the sheet already works. */
const assigned = computed(() =>
  editing.value
    ? workers.value
        .filter((w) => w.participantId === editing.value?.id)
        .sort((a, b) => a.session - b.session)
    : [],
);

/** @param {Participant} entry */
async function openSheet(entry) {
  workSession.value = String(event.value?.currentSession ?? 1);
  workStation.value = '';
  Object.assign(draft, toEntryForm({ entry }));
  editing.value = entry;
  formError.value = '';
  fields.value = {};
  savedCars.value = [];
  sheetOpen.value = true;
  if (entry.memberId === null) return;
  try {
    const { items: cars } = await participantsApi.memberCars(entry.id);
    if (editing.value?.id === entry.id) savedCars.value = cars;
  } catch {
    // The saved cars are a shortcut; typing the car still works without them.
  }
}

/** @param {{ checkIn: boolean, printLabel?: boolean }} options */
async function save({ checkIn, printLabel = false }) {
  const entry = editing.value;
  if (!entry) return;
  const { body, errors } = fromCheckinForm(draft);
  fields.value = errors;
  if (Object.keys(errors).length > 0) {
    formError.value = 'Please check the highlighted fields';
    return;
  }
  const tab = printLabel ? labelTab() : null;
  busy.value = true;
  formError.value = '';
  try {
    applyResult(await participantsApi.updateParticipant(entry.id, body));
    if (workStation.value) {
      // Assigned now; worker check-in marks them here when they report to the station.
      applyWorkerResult(
        await workersApi.addWorkerCheckin(entry.eventId, {
          participantId: entry.id,
          station: workStation.value,
          session: Number(workSession.value),
          runGroupId: null,
          checkedIn: false,
        }),
        entry.eventId,
      );
      workStation.value = '';
    }
    // Always sent: `entry` is the list as it was when the sheet opened, and another phone may have
    // unchecked the driver since. Checking in twice is harmless.
    if (checkIn) applyResult(await participantsApi.setCheckedIn(entry.id, true));
    sheetOpen.value = false;
    tab?.show(labelUrl(String(club.value?.shortName ?? ''), entry.eventId, entry.id));
    toasts.success(
      `${checkIn ? 'Checked in' : 'Saved'} ${entry.firstName} ${entry.lastName}, car ${String(body.carNumber ?? entry.carNumber)}`,
    );
  } catch (err) {
    tab?.cancel();
    if (err instanceof ApiError && err.fields) fields.value = err.fields;
    formError.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="stack">
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <DeskHeader title="Driver check-in" :done="checkedCount" :total="items.length" label="checked in" />

      <div class="filters">
        <SearchField :id="SEARCH_ID" v-model="filter.text" label="Find a driver" placeholder="Car number, name or scan" large @keydown.enter="onSearchEnter" />
        <FilterChips v-model="filter.show" label="Show" :options="showOptions" />
      </div>

      <EmptyState v-if="items.length === 0" title="No drivers yet" text="Drivers appear here once registration adds them." />
      <p v-else-if="shown.length === 0" class="muted">No drivers match.</p>
      <ul v-else class="drivers" data-testid="checkin-list">
        <li v-for="entry in shown" :key="entry.id" class="driver" :class="{ done: entry.checkedIn }" :data-car="entry.carNumber">
          <button class="who" type="button" :aria-label="`Open check-in sheet for car ${entry.carNumber}`" @click="openSheet(entry)">
            <span class="number">{{ entry.carNumber }}</span>
            <span class="details">
              <strong>{{ entry.lastName }}, {{ entry.firstName }}</strong>
              <span class="muted">
                {{ entry.className }}<template v-if="entryCarText(entry)"> · {{ entryCarText(entry) }}</template>
              </span>
              <span v-if="entry.runGroupId !== null" class="group">
                <span class="dot" :style="{ background: groupById.get(entry.runGroupId)?.color ?? 'transparent' }" aria-hidden="true" />
                {{ groupById.get(entry.runGroupId)?.name }}
              </span>
            </span>
          </button>
          <span class="toggles">
            <button
              class="btn"
              :class="entry.paid ? 'on' : ''"
              type="button"
              :aria-pressed="entry.paid"
              :disabled="pending.has(`${entry.id}:paid`)"
              @click="toggle(entry, 'paid')"
            >
              Paid
            </button>
            <button
              class="btn"
              :class="entry.checkedIn ? 'on' : 'btn-primary'"
              type="button"
              :aria-pressed="entry.checkedIn"
              :disabled="pending.has(`${entry.id}:checkedIn`)"
              @click="toggle(entry, 'checkedIn')"
            >
              <CircleCheck v-if="entry.checkedIn" :size="18" aria-hidden="true" />
              {{ entry.checkedIn ? 'Checked in' : 'Check in' }}
            </button>
          </span>
        </li>
      </ul>

      <AppDialog v-model:open="sheetOpen" :title="editing ? `${editing.firstName} ${editing.lastName}` : 'Check in'">
        <form class="form wide" novalidate @submit.prevent="save({ checkIn: true })">
          <p v-if="formError" class="alert" role="alert">{{ formError }}</p>
          <EntryForm
            v-if="sheetOpen && editing"
            :form="draft"
            :fields="fields"
            :event-id="event.id"
            :class-options="classOptions"
            :run-groups="runGroups"
            :is-new="false"
            :member-id="editing.memberId"
            :entry-id="editing.id"
            :saved-cars="savedCars"
            checkin
          />
          <fieldset v-if="sheetOpen && editing" class="work">
            <legend>Works at</legend>
            <ul v-if="assigned.length > 0" class="assigned" data-testid="assigned">
              <li v-for="w in assigned" :key="w.id">{{ w.station }}, session {{ w.session }}{{ w.checkedIn ? ' (here)' : '' }}</li>
            </ul>
            <div class="work-grid">
              <SelectField v-model="workSession" label="Work session" :options="sessionOptions" />
              <SelectField v-model="workStation" label="Station" :options="stationOptions" />
            </div>
          </fieldset>
          <div class="form-actions">
            <button class="btn" type="button" @click="sheetOpen = false">Cancel</button>
            <button class="btn" type="button" :disabled="busy" @click="save({ checkIn: false })">Save</button>
            <button class="btn" type="button" :disabled="busy" @click="save({ checkIn: true, printLabel: true })">
              <Printer :size="18" aria-hidden="true" /> Check in &amp; print label
            </button>
            <button class="btn btn-primary" type="submit" :disabled="busy">Save &amp; check in</button>
          </div>
        </form>
      </AppDialog>
    </template>
  </section>
</template>

<style scoped>
.work {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-2);
  margin: var(--space-2) 0 0;
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
}
.work legend {
  font-weight: 600;
}
.work-grid {
  display: grid;
  gap: var(--space-2);
  grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
}
.assigned {
  margin: 0;
  padding-left: var(--space-4);
}
/* Search and filters stay in view while the list scrolls; drivers fill the width, two or three
   to a row on a tablet or laptop (UI redesign, step 6). */
.filters {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  align-items: center;
  padding: var(--space-2) 0;
  background: var(--color-bg);
}
.search-field {
  flex: 1 1 16rem;
  max-width: 30rem;
}
.drivers {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(24rem, 100%), 1fr));
  gap: var(--space-2);
  padding: 0;
  margin: 0;
  list-style: none;
}
.driver {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;
  padding: var(--space-2);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-2);
  background: var(--color-surface);
}
.driver.done {
  border-color: var(--color-ok);
  box-shadow: inset calc(var(--border-width) * 4) 0 0 var(--color-ok);
}
.who {
  display: flex;
  flex: 1 1 14rem;
  gap: var(--space-3);
  align-items: center;
  min-height: var(--tap-target);
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.number {
  min-width: 3ch;
  font-weight: 700;
  font-size: var(--font-size-4);
}
.details {
  display: grid;
  min-width: 0;
}
.group {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
}
.dot {
  display: inline-block;
  width: 0.8em;
  height: 0.8em;
  border-radius: 50%;
}
.toggles {
  display: flex;
  gap: var(--space-2);
}
.toggles .btn {
  gap: var(--space-1);
}
.toggles .on {
  border-color: var(--color-ok);
  color: var(--color-ok);
  font-weight: 600;
}
</style>
