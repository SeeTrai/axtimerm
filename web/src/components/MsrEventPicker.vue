<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Registration import from MotorsportReg (phase-11 P11.2): load the club's MSR events and pick
     one. The page fetches its entries (so a file chosen meanwhile wins over a slow answer) and
     imports them as a file. Only shown when the club turned MotorsportReg on, or greyed out with a
     note while the integration is paused. -->
<script setup>
import { computed, ref } from 'vue';
import * as msrApi from '../api/msr.js';
import { formatEventDate } from '../eventForm.js';
import SelectField from './SelectField.vue';

const props = defineProps({
  eventId: { type: Number, required: true },
  /** The page is getting entries. */
  fetching: { type: Boolean, default: false },
  /** MotorsportReg is paused until checked against MSR's current API: greyed out, with a note. */
  paused: { type: Boolean, default: false },
});
const emit = defineEmits({
  /** @param {import('../api/msr.js').MsrEvent} _event */
  pick: (_event) => true,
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

function bringIn() {
  const event = events.value?.find((e) => e.id === chosen.value);
  if (event) emit('pick', event);
}
</script>

<template>
  <div class="card msr-picker" :class="{ 'msr-paused': paused }" data-testid="msr-import">
    <h2>From MotorsportReg</h2>
    <p v-if="paused" class="msr-note" role="note" data-testid="msr-paused">
      Not available yet. The MotorsportReg integration is pending verification against
      MotorsportReg's current API, so it is turned off for now. Use a CSV file exported from
      MotorsportReg instead.
    </p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <template v-if="events === null">
      <p class="muted">Bring in an event's registrations straight from MotorsportReg (needs the internet).</p>
      <div class="form-actions">
        <button class="btn" type="button" :disabled="busy || paused" @click="load">
          {{ busy ? 'Loading…' : 'Load MotorsportReg events' }}
        </button>
      </div>
    </template>
    <p v-else-if="events.length === 0" class="muted">MotorsportReg lists no events for the club.</p>
    <form v-else class="msr-row" novalidate @submit.prevent="bringIn">
      <SelectField v-model="chosen" label="MotorsportReg event" :options="options" />
      <button class="btn btn-primary" type="submit" :disabled="busy || fetching || chosen === ''">
        {{ fetching ? 'Getting entries…' : 'Get entries' }}
      </button>
    </form>
  </div>
</template>

<style scoped>
.msr-paused > :not(h2, .msr-note) {
  opacity: 0.55;
}
.msr-note {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-2);
  background: var(--color-surface-2);
}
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
