<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- The fields of a registration entry, shared by "register" and "edit". The car number is
     checked against the event as it is typed. -->
<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import * as participantsApi from '../../../api/participants.js';
import FormField from '../../../components/FormField.vue';
import SelectField from '../../../components/SelectField.vue';

const props = defineProps({
  /** @type {import('vue').PropType<import('../../../registration.js').EntryForm>} */
  form: { type: Object, required: true },
  /** @type {import('vue').PropType<Record<string, string>>} */
  fields: { type: Object, default: () => ({}) },
  eventId: { type: Number, required: true },
  /** @type {import('vue').PropType<{ value: string, label: string }[]>} */
  classOptions: { type: Array, required: true },
  /** @type {import('vue').PropType<import('../../../api/events.js').RunGroup[]>} */
  runGroups: { type: Array, required: true },
  isNew: { type: Boolean, default: true },
  /** Set when registering or editing a member's entry. */
  memberId: { type: Number, default: null },
  /** Set when editing. */
  entryId: { type: Number, default: null },
  /**
   * The check-in sheet (P3.6): only what the desk may change (car, number, class, run group,
   * worker role); names, paid, notes and rookie stay with registration.
   */
  checkin: { type: Boolean, default: false },
  /** The member's saved cars, offered as a pick list. @type {import('vue').PropType<import('../../../api/members.js').MemberCar[]>} */
  savedCars: { type: Array, default: () => [] },
});

/** @param {import('../../../api/members.js').MemberCar} car */
const carText = (car) => [car.year, car.make, car.model, car.color].filter(Boolean).join(' ');
const savedCarOptions = computed(() => [
  { value: '', label: 'Pick a saved car' },
  ...props.savedCars.map((car, i) => ({ value: String(i), label: carText(car) })),
]);
const pickedCar = ref('');
watch(pickedCar, (index) => {
  const car = index === '' ? null : props.savedCars[Number(index)];
  if (!car) return;
  // The form object belongs to the parent, which shows these fields; filling it is the point.
  Object.assign(props.form, {
    carYear: car.year == null ? '' : String(car.year),
    carMake: car.make,
    carModel: car.model,
    carColor: car.color,
  });
});

const groupOptions = computed(() => [
  { value: '', label: props.isNew ? 'By class (or none)' : 'No run group' },
  ...props.runGroups.map((g) => ({ value: String(g.id), label: g.name })),
]);

/** @param {string} key */
const err = (key) => props.fields[key] ?? '';

// Live car number check: an entry with the number is an error, a member's dedicated number only
// a hint (the registrar may give it out for the day).
const numberNote = ref('');
const numberTaken = ref(false);
/** @type {ReturnType<typeof setTimeout> | undefined} */
let timer;
/** @type {AbortController | null} */
let inFlight = null;
watch(
  () => [props.form.carNumber, props.form.className],
  () => {
    clearTimeout(timer);
    inFlight?.abort();
    numberNote.value = '';
    numberTaken.value = false;
    const number = props.form.carNumber.trim();
    if (!number) return;
    timer = setTimeout(async () => {
      const controller = new AbortController();
      inFlight = controller;
      try {
        const check = await participantsApi.checkCarNumber(
          props.eventId,
          {
            number,
            className: props.form.className,
            excludeId: props.entryId ?? undefined,
            memberId: props.memberId ?? undefined,
          },
          { signal: controller.signal },
        );
        const [taken] = check.taken;
        const [owner] = check.dedicated;
        if (taken) {
          numberTaken.value = true;
          numberNote.value = `Already used by ${taken.firstName} ${taken.lastName} (${taken.className})`;
        } else if (owner) {
          numberNote.value = `${owner.firstName} ${owner.lastName}’s number`;
        }
      } catch {
        // A failed check is not an error: the server checks again on save.
      }
    }, 250);
  },
);
onBeforeUnmount(() => {
  clearTimeout(timer);
  inFlight?.abort();
});
</script>

<template>
  <div class="entry-form">
    <div class="grid">
      <template v-if="!checkin">
        <FormField v-model="form.firstName" label="First name" :error="err('firstName')" autocomplete="off" required />
        <FormField v-model="form.lastName" label="Last name" :error="err('lastName')" autocomplete="off" required />
      </template>
      <FormField
        v-model="form.carNumber"
        label="Car number"
        :error="err('carNumber') || (numberTaken ? numberNote : '')"
        :hint="numberTaken ? '' : numberNote"
        autocomplete="off"
        required
      />
      <SelectField
        v-model="form.className"
        label="Class"
        :options="[{ value: '', label: 'Choose a class' }, ...classOptions]"
        :error="err('className')"
      />
      <SelectField v-model="form.runGroupId" label="Run group" :options="groupOptions" :error="err('runGroupId')" />
    </div>
    <SelectField v-if="savedCars.length > 0" v-model="pickedCar" label="Saved car" :options="savedCarOptions" />
    <div class="grid">
      <FormField v-model="form.carYear" label="Car year" :error="err('carYear')" autocomplete="off" />
      <FormField v-model="form.carMake" label="Make" :error="err('carMake')" autocomplete="off" />
      <FormField v-model="form.carModel" label="Model" :error="err('carModel')" autocomplete="off" />
      <FormField v-model="form.carColor" label="Color" :error="err('carColor')" autocomplete="off" />
    </div>
    <div class="grid">
      <FormField v-model="form.workerRole" label="Worker role" :error="err('workerRole')" hint="For example Corner 3 or Timing" autocomplete="off" />
      <FormField v-if="!checkin" v-model="form.notes" label="Notes" :error="err('notes')" autocomplete="off" />
    </div>
    <div v-if="!checkin" class="checks">
      <label class="check"><input v-model="form.paid" type="checkbox" /> Paid</label>
      <label class="check"><input v-model="form.isRookie" type="checkbox" /> Rookie</label>
      <label v-if="isNew && memberId === null" class="check">
        <input v-model="form.createMember" type="checkbox" /> Also add to the club’s members
      </label>
    </div>
  </div>
</template>

<style scoped>
.entry-form {
  display: grid;
  gap: var(--space-3);
}
.grid {
  display: grid;
  gap: var(--space-3);
  grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
}
.entry-form :deep(.field) {
  align-content: start;
}
.entry-form :deep(.field input),
.entry-form :deep(.field select) {
  width: 100%;
  min-width: 0;
}
.checks {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-4);
}
.check {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  font-weight: 600;
  min-height: var(--tap-target);
}
</style>
