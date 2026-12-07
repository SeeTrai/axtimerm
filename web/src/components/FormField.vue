<!-- SPDX-License-Identifier: GPL-3.0-only -->
<script setup>
import { useId } from 'vue';

defineProps({
  label: { type: String, required: true },
  error: { type: String, default: '' },
  hint: { type: String, default: '' },
  type: { type: String, default: 'text' },
  autocomplete: { type: String, default: undefined },
  required: { type: Boolean, default: false },
});
const model = defineModel({ type: String, default: '' });
const id = useId();
</script>

<template>
  <div class="field" :class="{ 'field-invalid': error }">
    <label :for="id">{{ label }}</label>
    <input
      :id="id"
      v-model="model"
      :type="type"
      :autocomplete="autocomplete"
      :required="required"
      :aria-invalid="error ? 'true' : undefined"
      :aria-describedby="error || hint ? `${id}-note` : undefined"
    />
    <p v-if="error" :id="`${id}-note`" class="field-error">{{ error }}</p>
    <p v-else-if="hint" :id="`${id}-note`" class="field-hint">{{ hint }}</p>
  </div>
</template>

<style scoped>
.field {
  display: grid;
  gap: var(--space-1);
}
label {
  font-weight: 600;
}
input {
  min-height: var(--tap-target);
  padding: var(--space-2) var(--space-3);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  background: var(--color-surface);
}
.field-invalid input {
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
