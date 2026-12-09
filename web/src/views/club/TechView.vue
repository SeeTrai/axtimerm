<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Tech inspection (phase-03 P3.6, rm's tech screen): every car in the event, find one by number,
     tick it when it passes, and optionally note what the inspector saw. Saves at once and shows
     other inspectors' ticks live. -->
<script setup>
import { CircleCheck, NotebookPen } from '@lucide/vue';
import { computed, reactive, ref } from 'vue';
import * as participantsApi from '../../api/participants.js';
import AppDialog from '../../components/AppDialog.vue';
import DeskHeader from '../../components/DeskHeader.vue';
import EmptyState from '../../components/EmptyState.vue';
import FilterChips from '../../components/FilterChips.vue';
import FormField from '../../components/FormField.vue';
import SearchField from '../../components/SearchField.vue';
import { useEventEntries } from '../../composables/useEventEntries.js';
import { entryCarText, searchEntries } from '../../registration.js';
import { useToastsStore } from '../../stores/toasts.js';

/** @typedef {import('../../api/participants.js').Participant} Participant */

const toasts = useToastsStore();
const { event, items, loading, error, applyResult } = useEventEntries();

const filter = reactive({ text: '', show: 'all' });
const techedCount = computed(() => items.value.filter((p) => p.teched).length);
const showOptions = computed(() => [
  { value: 'todo', label: 'To do', count: items.value.length - techedCount.value },
  { value: 'done', label: 'Passed', count: techedCount.value },
  { value: 'all', label: 'All', count: items.value.length },
]);
const shown = computed(() =>
  searchEntries(items.value, filter.text).filter(
    (p) => filter.show === 'all' || (filter.show === 'done') === p.teched,
  ),
);
const pending = ref(new Set());

/**
 * @param {Participant} entry
 * @param {boolean} value
 * @param {string} [note]
 */
async function setTech(entry, value, note) {
  if (pending.value.has(entry.id)) return false;
  pending.value = new Set([...pending.value, entry.id]);
  try {
    applyResult(await participantsApi.setTeched(entry.id, value, note));
    return true;
  } catch (err) {
    toasts.error(err);
    return false;
  } finally {
    const next = new Set(pending.value);
    next.delete(entry.id);
    pending.value = next;
  }
}

/**
 * The browser has already ticked or unticked the box; if saving fails, put it back to what is
 * saved, so a failed save never looks like a pass.
 * @param {Participant} entry
 * @param {Event} domEvent
 */
async function onTick(entry, domEvent) {
  const box = /** @type {HTMLInputElement} */ (domEvent.target);
  const saved = await setTech(entry, box.checked);
  if (!saved) box.checked = items.value.find((p) => p.id === entry.id)?.teched ?? entry.teched;
}

// The note dialog
const noteOpen = ref(false);
/** @type {import('vue').Ref<Participant | null>} */
const noting = ref(null);
const noteText = ref('');

/** @param {Participant} entry */
function openNote(entry) {
  noting.value = entry;
  noteText.value = entry.techNote;
  noteOpen.value = true;
}

/** @param {boolean} passed */
async function saveNote(passed) {
  const entry = noting.value;
  if (!entry) return;
  if (await setTech(entry, passed, noteText.value.trim())) noteOpen.value = false;
}
</script>

<template>
  <section class="stack">
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <DeskHeader title="Tech inspection" :done="techedCount" :total="items.length" label="teched" />

      <div class="filters">
        <SearchField v-model="filter.text" label="Find a car" placeholder="Car number or name" large />
        <FilterChips v-model="filter.show" label="Show" :options="showOptions" />
      </div>

      <EmptyState v-if="items.length === 0" title="No cars yet" text="Cars appear here once registration adds them." />
      <p v-else-if="shown.length === 0" class="muted">No cars match.</p>
      <ul v-else class="cars" data-testid="tech-list">
        <li v-for="entry in shown" :key="entry.id" class="car" :class="{ done: entry.teched }" :data-car="entry.carNumber">
          <label class="tick">
            <input
              type="checkbox"
              :checked="entry.teched"
              :disabled="pending.has(entry.id)"
              @change="onTick(entry, $event)"
            />
            <span class="number">{{ entry.carNumber }}</span>
            <span class="details">
              <strong>{{ entryCarText(entry) || 'Car not entered' }}</strong>
              <span class="muted">{{ entry.lastName }}, {{ entry.firstName }} · {{ entry.className }}</span>
              <span v-if="entry.techNote" class="note">{{ entry.techNote }}</span>
            </span>
            <span v-if="entry.teched" class="passed"><CircleCheck :size="18" aria-hidden="true" /> Passed</span>
          </label>
          <button class="icon-btn" type="button" :aria-label="`Note for car ${entry.carNumber}`" @click="openNote(entry)">
            <NotebookPen :size="20" aria-hidden="true" />
          </button>
        </li>
      </ul>

      <AppDialog v-model:open="noteOpen" :title="noting ? `Car ${noting.carNumber}` : 'Tech note'">
        <form class="form" novalidate @submit.prevent="saveNote(true)">
          <FormField v-model="noteText" label="Tech note" hint="For example: loose battery, fixed" autocomplete="off" />
          <div class="form-actions">
            <button class="btn" type="button" @click="noteOpen = false">Cancel</button>
            <button class="btn" type="button" :disabled="noting !== null && pending.has(noting.id)" @click="saveNote(false)">Save, not passed</button>
            <button class="btn btn-primary" type="submit" :disabled="noting !== null && pending.has(noting.id)">Save &amp; pass</button>
          </div>
        </form>
      </AppDialog>
    </template>
  </section>
</template>

<style scoped>
/* Search and filters stay in view while the list scrolls; the cars fill the width, two or three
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
.cars {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(22rem, 100%), 1fr));
  gap: var(--space-2);
  padding: 0;
  margin: 0;
  list-style: none;
}
.car {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;
  padding: var(--space-2);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-2);
  background: var(--color-surface);
}
.car.done {
  border-color: var(--color-ok);
  box-shadow: inset calc(var(--border-width) * 4) 0 0 var(--color-ok);
}
.passed {
  display: inline-flex;
  flex: none;
  gap: var(--space-1);
  align-items: center;
  margin-left: auto;
  color: var(--color-ok);
  font-weight: 600;
}
.tick {
  display: flex;
  flex: 1;
  gap: var(--space-3);
  align-items: center;
  min-height: var(--tap-target);
  cursor: pointer;
}
.tick input {
  width: var(--check-size-lg);
  height: var(--check-size-lg);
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
.note {
  font-style: italic;
}
</style>
