<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- The club fields, shared by "Add a club" and club settings. -->
<script setup>
import FormField from './FormField.vue';

defineProps({
  /** @type {import('vue').PropType<Record<string, string>>} */
  fields: { type: Object, default: () => ({}) },
  busy: { type: Boolean, default: false },
  submitLabel: { type: String, required: true },
});
const emit = defineEmits(['submit']);
/** Seconds are typed as text and converted to integer ms by the parent (AGENTS.md rule 3). */
const model = defineModel({
  /** @type {import('vue').PropType<{ name: string, shortName: string, conePenaltySeconds: string, uniqueNumberPerClass: boolean }>} */
  type: Object,
  required: true,
});
</script>

<template>
  <form class="form" novalidate @submit.prevent="emit('submit')">
    <FormField v-model="model.name" label="Club name" :error="fields.name" required />
    <FormField
      v-model="model.shortName"
      label="Short name"
      :hint="`Used in web addresses: /c/${model.shortName || 'short-name'}`"
      :error="fields.shortName"
      required
    />
    <FormField
      v-model="model.conePenaltySeconds"
      label="Default cone penalty (seconds)"
      type="text"
      hint="Each event starts with this; usually 2"
      :error="fields.defaultConePenaltyMs"
      required
    />
    <label class="check">
      <input v-model="model.uniqueNumberPerClass" type="checkbox" />
      <span>
        Car numbers only need to be unique within a class
        <span class="muted">(otherwise every car number is unique in an event)</span>
      </span>
    </label>
    <div class="form-actions">
      <slot name="actions" />
      <button class="btn btn-primary" type="submit" :disabled="busy">{{ submitLabel }}</button>
    </div>
  </form>
</template>

<style scoped>
.check {
  display: flex;
  gap: var(--space-2);
  align-items: flex-start;
}
.check input {
  margin-top: var(--space-1);
}
</style>
