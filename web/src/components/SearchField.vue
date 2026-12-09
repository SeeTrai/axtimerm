<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!--
  A search box with a magnifier icon and a hidden label, for the find-a-driver and filter boxes on
  list screens. It looks like every other text box (base.css), with the focus ring around the
  whole box. Other attributes (data-testid, inputmode) go to the <input>.
-->
<script setup>
import { Search } from '@lucide/vue';

defineOptions({ inheritAttrs: false });
defineProps({
  /** Read by screen readers; the placeholder shows the same idea on screen. */
  label: { type: String, required: true },
  placeholder: { type: String, default: '' },
  /** Bigger text for operator screens used at arm's length (tech, driver check-in). */
  large: { type: Boolean, default: false },
});
const model = defineModel({ type: String, default: '' });
</script>

<template>
  <label class="search-field" :class="{ 'search-field-large': large }">
    <Search :size="large ? 20 : 18" aria-hidden="true" />
    <span class="visually-hidden">{{ label }}</span>
    <input v-model="model" type="search" :placeholder="placeholder" autocomplete="off" v-bind="$attrs" />
  </label>
</template>

<style scoped>
.search-field {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
  min-height: var(--tap-target);
  padding-inline: var(--space-3);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  background: var(--color-surface);
  color: var(--color-text);
}
.search-field:focus-within {
  outline: var(--focus-width) solid var(--color-focus);
  outline-offset: 2px;
}
/* The box is the border; the input inside is bare so there's one ring, not two. */
.search-field input {
  flex: 1;
  min-width: 0;
  /* The wrapper keeps the tap height, so the box is as tall as any other text box. */
  min-height: 0;
  padding-inline: 0;
  border: 0;
  background: transparent;
}
.search-field-large input {
  font-size: var(--font-size-3);
}
.search-field input:focus-visible {
  outline: none;
}
</style>
