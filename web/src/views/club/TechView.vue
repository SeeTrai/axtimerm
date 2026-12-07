<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- Tech inspection (phase-03 P3.6, rm's tech screen): every car in the event, find one by number,
     tick it when it passes, and optionally note what the inspector saw. Saves at once and shows
     other inspectors' ticks live. -->
<script setup>
import { NotebookPen, Search } from '@lucide/vue';
import { computed, reactive, ref } from 'vue';
import * as participantsApi from '../../api/participants.js';
import AppDialog from '../../components/AppDialog.vue';
import EmptyState from '../../components/EmptyState.vue';
import FormField from '../../components/FormField.vue';
import PageHeader from '../../components/PageHeader.vue';
import { useEventEntries } from '../../composables/useEventEntries.js';
import { entryCarText, searchEntries } from '../../registration.js';
import { useToastsStore } from '../../stores/toasts.js';

/** @typedef {import('../../api/participants.js').Participant} Participant */

const toasts = useToastsStore();
const { club, event, items, loading, error, applyResult } = useEventEntries();

const filter = reactive({ text: '', notTeched: false });
const shown = computed(() =>
  searchEntries(items.value, filter.text).filter((p) => !filter.notTeched || !p.teched),
);
const summary = computed(() => {
  const teched = items.value.filter((p) => p.teched).length;
  return `${teched} of ${items.value.length} teched`;
});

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
    <p v-if="club && event"><RouterLink :to="`/c/${club.shortName}/events/${event.id}`">← {{ event.name }}</RouterLink></p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <PageHeader title="Tech inspection" :description="summary" />

      <div class="filters">
        <label class="search">
          <Search :size="20" aria-hidden="true" />
          <span class="visually-hidden">Find a car</span>
          <input v-model="filter.text" type="search" placeholder="Car number or name" autocomplete="off" inputmode="search" />
        </label>
        <label class="check"><input v-model="filter.notTeched" type="checkbox" /> Not teched yet</label>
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
.filters {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
}
.search {
  display: flex;
  flex: 1 1 16rem;
  gap: var(--space-2);
  align-items: center;
  max-width: 30rem;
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
  font-size: var(--font-size-3);
}
.check {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  min-height: var(--tap-target);
}
.cars {
  display: grid;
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
  border-left: calc(var(--border-width) * 4) solid var(--color-ok);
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
  width: 1.8rem;
  height: 1.8rem;
}
.number {
  min-width: 3ch;
  font-weight: 700;
  font-size: var(--font-size-4);
}
.details {
  display: grid;
}
.note {
  font-style: italic;
}
</style>
