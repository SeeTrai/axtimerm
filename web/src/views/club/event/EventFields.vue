<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- The settings of an event: used by the New event page and Event setup. Edits the `form` object
     it is given (from eventForm.js); the parent saves it. -->
<script setup>
import { computed } from 'vue';
import FormField from '../../../components/FormField.vue';
import SelectField from '../../../components/SelectField.vue';

const props = defineProps({
  /** @type {import('vue').PropType<import('../../../eventForm.js').EventForm>} */
  form: { type: Object, required: true },
  fields: { type: Object, default: () => ({}) },
  /** @type {import('vue').PropType<{ id: number, year: number }[]>} */
  seasons: { type: Array, required: true },
});

/** @param {string} key */
const err = (key) => /** @type {Record<string, string>} */ (props.fields)[key] ?? '';
const seasonOptions = computed(() =>
  props.seasons.map((s) => ({ value: String(s.id), label: `${s.year} season` })),
);
const coneModes = [
  { value: 'advanced', label: 'Advanced (cones per run, by station)' },
  { value: 'basic', label: 'Basic (cones on the run only)' },
];
</script>

<template>
  <div class="event-fields stack">
    <fieldset>
      <legend>Event</legend>
      <div class="grid">
        <FormField v-model="form.name" label="Event name" :error="err('name')" required />
        <FormField v-model="form.date" label="Date" type="date" :error="err('date')" required />
        <SelectField v-model="form.seasonId" label="Season" :options="seasonOptions" :error="err('seasonId')" />
        <FormField v-model="form.locationName" label="Location" :error="err('locationName')" />
        <FormField v-model="form.courseDesigner" label="Course designer" :error="err('courseDesigner')" />
      </div>
    </fieldset>

    <fieldset v-if="form.resultsSettled !== undefined">
      <legend>Settled results</legend>
      <label class="check">
        <input v-model="form.resultsSettled" type="checkbox" />
        Keep the results as they were published
      </label>
      <p class="muted">
        Nothing scores this event again. Untick and save to correct its runs: the next change or
        recalculation scores the whole event with RM 3's rules, which can move places and points. Importing
        the RM 2 backup again brings the published results back.
      </p>
    </fieldset>

    <fieldset>
      <legend>Points</legend>
      <div class="grid">
        <label class="check">
          <input v-model="form.countsForPoints" type="checkbox" />
          Counts for season points
        </label>
        <FormField
          v-model="form.eventNumber"
          label="Event number in the season"
          :error="err('eventNumber')"
          hint="0 if it isn't a points event"
        />
      </div>
    </fieldset>

    <fieldset>
      <legend>Runs</legend>
      <div class="grid">
        <FormField v-model="form.sessions" label="Sessions (heats)" :error="err('sessions')" />
        <FormField
          v-model="form.maxRunsPerDriver"
          label="Runs that count per driver"
          :error="err('maxRunsPerDriver')"
          hint="0 for no limit"
        />
        <FormField v-model="form.conePenaltySeconds" label="Cone penalty (seconds)" :error="err('conePenaltyMs')" />
        <FormField v-model="form.numberOfSplits" label="Split times" :error="err('numberOfSplits')" hint="0 if the timer has no splits" />
        <SelectField v-model="form.coneCounterMode" label="Cone counting" :options="coneModes" :error="err('coneCounterMode')" />
        <label class="check">
          <input v-model="form.uniqueNumberPerClass" type="checkbox" />
          Car numbers only need to be unique within a class
        </label>
      </div>
    </fieldset>
  </div>
</template>

<style scoped>
fieldset {
  display: grid;
  gap: var(--space-3);
  border: 0;
  padding: 0;
  margin: 0;
}
legend {
  font-weight: 600;
  font-size: var(--font-size-3);
  margin-bottom: var(--space-2);
}
.grid {
  display: grid;
  gap: var(--space-3);
  grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
}
.event-fields :deep(.field) {
  align-content: start;
}
.event-fields :deep(.field input),
.event-fields :deep(.field select) {
  width: 100%;
  min-width: 0;
}
</style>
