<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!--
  Pick one class group, or all (P6.1). A row of toggle buttons that scrolls sideways on a phone,
  so a driver gets to their class with one tap. Classes starred on this device (the leaderboards)
  carry a small star; the caller puts them first.
-->
<script setup>
import { Star } from '@lucide/vue';

defineProps({
  /** @type {import('vue').PropType<string[]>} */
  classes: { type: Array, required: true },
  label: { type: String, default: 'Class' },
  /** @type {import('vue').PropType<string[]>} */
  starred: { type: Array, default: () => [] },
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
    ><Star v-if="starred.includes(name)" class="star" :size="14" aria-hidden="true" fill="currentColor" />{{ name }}<span v-if="starred.includes(name)" class="visually-hidden"> (starred)</span></button>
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
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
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
.star {
  color: var(--color-accent);
}
.chip[aria-pressed='true'] .star {
  color: inherit;
}
</style>
