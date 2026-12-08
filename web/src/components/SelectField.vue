<!-- SPDX-License-Identifier: GPL-3.0-only -->
<script setup>
import { useId } from 'vue';

defineProps({
  label: { type: String, required: true },
  /** @type {import('vue').PropType<{ value: string, label: string }[]>} */
  options: { type: Array, required: true },
  error: { type: String, default: '' },
  hint: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
});
const model = defineModel({ type: String, default: '' });
const id = useId();
</script>

<template>
  <div class="field" :class="{ 'field-invalid': error }">
    <label :for="id">{{ label }}</label>
    <select
      :id="id"
      v-model="model"
      :disabled="disabled"
      :aria-invalid="error ? 'true' : undefined"
      :aria-describedby="error || hint ? `${id}-note` : undefined"
    >
      <option v-for="option in options" :key="option.value" :value="option.value">
        {{ option.label }}
      </option>
    </select>
    <p v-if="error" :id="`${id}-note`" class="field-error">{{ error }}</p>
    <p v-else-if="hint" :id="`${id}-note`" class="field-hint">{{ hint }}</p>
  </div>
</template>

<style scoped>
.field {
  display: grid;
  gap: var(--space-1);
  /* A long option must not widen a grid column past the screen on phones. */
  min-width: 0;
}
label {
  font-weight: 600;
}
select {
  min-width: 0;
  min-height: var(--tap-target);
  padding: var(--space-2) var(--space-3);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  background: var(--color-surface);
  color: var(--color-text);
}
.field-invalid select {
  border-color: var(--color-danger);
}
.field-error {
  color: var(--color-danger);
  font-size: var(--font-size-1);
}
.field-hint {
  color: var(--color-text-muted);
  font-size: var(--font-size-1);
}
</style>
