<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- A season's scoring settings. Points rules apply from Phase 7; they're set here with the season. -->
<script setup>
import { ref, watch } from 'vue';
import { ApiError } from '../../../api/client.js';
import { updateSeason } from '../../../api/seasons.js';
import FormField from '../../../components/FormField.vue';
import SelectField from '../../../components/SelectField.vue';
import { fromSettingsForm, toSettingsForm } from '../../../seasonForm.js';
import { useToastsStore } from '../../../stores/toasts.js';

const props = defineProps({
  /** @type {import('vue').PropType<import('../../../api/seasons.js').Season>} */
  season: { type: Object, required: true },
});
const emit = defineEmits(['saved']);
const toasts = useToastsStore();

const form = ref(toSettingsForm(props.season));
watch(
  () => props.season,
  (season) => {
    form.value = toSettingsForm(season);
  },
);
const busy = ref(false);
const error = ref('');
/** @type {import('vue').Ref<Record<string, string>>} */
const fields = ref({});

const pointsMethods = [
  { value: 'table', label: 'Points table by position' },
  { value: 'besttimediffpct', label: 'Best time % (class winner gets 1000)' },
];
const tieRules = [
  { value: 'rm', label: 'Shared place (RM 2)' },
  { value: 'finishes', label: 'Most wins, then 2nds…' },
];
const timeMethods = [
  { value: 'best', label: 'Best single run' },
  { value: 'sum_best_per_session', label: 'Sum of the best run in each session' },
  { value: 'sum_all', label: 'Sum of all runs' },
];

async function save() {
  error.value = '';
  const { body, fields: problems } = fromSettingsForm(form.value);
  fields.value = problems;
  if (Object.keys(problems).length > 0) return;
  busy.value = true;
  try {
    const { season } = await updateSeason(props.season.id, body);
    emit('saved', season);
    toasts.success('Season settings saved');
  } catch (err) {
    if (err instanceof ApiError && err.fields) fields.value = err.fields;
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <form class="form" novalidate @submit.prevent="save">
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <fieldset class="grid" :disabled="busy">
      <legend class="visually-hidden">Season settings</legend>
      <FormField
        v-model="form.conePenaltySeconds"
        label="Cone penalty (seconds)"
        hint="New events start with this"
        :error="fields.conePenaltyMs"
      />
      <FormField v-model="form.totalEvents" label="Planned events" :error="fields.totalEvents" />
      <SelectField
        v-model="form.timeCalcMethod"
        label="Event time"
        :options="timeMethods"
        :error="fields.timeCalcMethod"
      />
      <SelectField
        v-model="form.classPointsMethod"
        label="Class points"
        :options="pointsMethods"
        :error="fields.classPointsMethod"
      />
      <FormField
        v-model="form.classMaxEvents"
        label="Best events that count (class)"
        hint="0 counts every event"
        :error="fields.classMaxEvents"
      />
      <FormField
        v-model="form.paxMaxEvents"
        label="Best events that count (PAX)"
        hint="0 counts every event"
        :error="fields.paxMaxEvents"
      />
      <FormField
        v-model="form.eventsToQualify"
        label="Events to qualify"
        hint="0 means no minimum"
        :error="fields.eventsToQualify"
      />
      <SelectField
        v-model="form.standingsTieRule"
        label="Season ties"
        hint="RM 2 lists fewer events first in class"
        :options="tieRules"
        :error="fields.standingsTieRule"
      />
      <FormField
        v-model="form.minClassPoints"
        label="Points for taking part (class)"
        :error="fields.minClassPoints"
      />
      <FormField
        v-model="form.minPaxPoints"
        label="Points for taking part (PAX)"
        :error="fields.minPaxPoints"
      />
    </fieldset>
    <div class="form-actions">
      <button class="btn btn-primary" type="submit" :disabled="busy">Save settings</button>
    </div>
  </form>
</template>

<style scoped>
/* The fields flow into columns across the card instead of one long narrow list (UI redesign,
   step 11), so the whole season's settings fit on a laptop screen at once. */
.form {
  max-width: none;
}
.grid {
  border: 0;
  padding: 0;
  margin: 0;
  min-width: 0;
  display: grid;
  gap: var(--space-4);
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 14rem), 1fr));
  align-items: start;
}
/* Narrow columns: a text box shrinks to its column instead of its default size pushing it into
   the next one. */
.grid > :deep(*) {
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
}
</style>
