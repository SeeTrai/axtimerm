<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!--
  Pick one class group, or all (P6.1). A row of toggle buttons that scrolls sideways on a phone,
  so a driver gets to their class with one tap.
-->
<script setup>
defineProps({
  /** @type {import('vue').PropType<string[]>} */
  classes: { type: Array, required: true },
  label: { type: String, default: 'Class' },
});
const model = defineModel({ type: String, default: '' });
</script>

<template>
  <fieldset class="class-picker">
    <legend class="visually-hidden">{{ label }}</legend>
    <button type="button" class="chip" :aria-pressed="model === ''" @click="model = ''">All</button>
    <button
      v-for="name in classes"
      :key="name"
      type="button"
      class="chip"
      :aria-pressed="model === name"
      @click="model = model === name ? '' : name"
    >{{ name }}</button>
  </fieldset>
</template>

<style scoped>
.class-picker {
  display: flex;
  min-width: 0;
  margin: 0;
  border: 0;
  gap: var(--space-2);
  overflow-x: auto;
  padding: 0 0 var(--space-1);
}
.chip {
  flex: none;
  min-height: var(--tap-target);
  padding: 0 var(--space-3);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-pill);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  cursor: pointer;
}
.chip[aria-pressed='true'] {
  background: var(--color-accent);
  border-color: var(--color-accent);
  color: var(--color-accent-text);
}
</style>
