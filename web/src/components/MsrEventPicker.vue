<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Registration import from MotorsportReg (phase-11 P11.2): load the club's MSR events, pick
     one, and hand its entries to the import as a file, so the same preview and member matching
     apply. Only shown when the club turned MotorsportReg on. -->
<script setup>
import { computed, ref } from 'vue';
import * as msrApi from '../api/msr.js';
import { formatEventDate } from '../eventForm.js';
import SelectField from './SelectField.vue';

const props = defineProps({
  eventId: { type: Number, required: true },
});
const emit = defineEmits({
  /** @param {{ csv: string, name: string, entries: number, notComing: number }} _entries */
  entries: (_entries) => true,
});

/** @type {import('vue').Ref<import('../api/msr.js').MsrEvent[] | null>} */
const events = ref(null);
const chosen = ref('');
const busy = ref(false);
const error = ref('');

const options = computed(() => [
  { value: '', label: '— Choose an event —' },
  ...(events.value ?? []).map((e) => ({
    value: e.id,
    label: e.start ? `${formatEventDate(e.start)}: ${e.name}` : e.name,
  })),
]);

/** @param {unknown} err */
const message = (err) => (err instanceof Error ? err.message : String(err));

async function load() {
  busy.value = true;
  error.value = '';
  try {
    events.value = (await msrApi.listMsrEvents(props.eventId)).events;
    chosen.value = events.value[0]?.id ?? '';
  } catch (err) {
    error.value = message(err);
  } finally {
    busy.value = false;
  }
}

async function bringIn() {
  const event = events.value?.find((e) => e.id === chosen.value);
  if (!event) return;
  busy.value = true;
  error.value = '';
  try {
    const res = await msrApi.fetchMsrEntries(props.eventId, event.id);
    emit('entries', { ...res, name: event.name });
  } catch (err) {
    error.value = message(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="card msr-picker" data-testid="msr-import">
    <h2>From MotorsportReg</h2>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <template v-if="events === null">
      <p class="muted">Bring in an event's registrations straight from MotorsportReg (needs the internet).</p>
      <div class="form-actions">
        <button class="btn" type="button" :disabled="busy" @click="load">
          {{ busy ? 'Loading…' : 'Load MotorsportReg events' }}
        </button>
      </div>
    </template>
    <p v-else-if="events.length === 0" class="muted">MotorsportReg lists no events for the club.</p>
    <form v-else class="msr-row" novalidate @submit.prevent="bringIn">
      <SelectField v-model="chosen" label="MotorsportReg event" :options="options" />
      <button class="btn btn-primary" type="submit" :disabled="busy || chosen === ''">
        {{ busy ? 'Getting entries…' : 'Get entries' }}
      </button>
    </form>
  </div>
</template>

<style scoped>
.msr-picker {
  display: grid;
  gap: var(--space-2);
}
.msr-row {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: var(--space-2);
}
.msr-row > :first-child {
  flex: 1 1 20rem;
  min-width: 0;
}
</style>
