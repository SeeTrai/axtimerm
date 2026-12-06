<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- Edit a list of run groups: name, color and short label, in order. -->
<script setup>
import { ArrowDown, ArrowUp, Plus, Trash2 } from '@lucide/vue';
import { computed } from 'vue';
import { blankRunGroup } from '../../../eventForm.js';

/** @type {import('vue').ModelRef<import('../../../eventForm.js').RunGroupRow[]>} */
const rows = defineModel({ type: Array, required: true });
const props = defineProps({ fields: { type: Object, default: () => ({}) } });
// The API names problems `runGroups` or `runGroups.N.field`; show the first.
const problem = computed(
  () =>
    Object.entries(/** @type {Record<string, string>} */ (props.fields)).find(([key]) =>
      key.startsWith('runGroups'),
    )?.[1] ?? '',
);

/** @param {number} index @param {number} by */
function move(index, by) {
  const next = [...rows.value];
  const [row] = next.splice(index, 1);
  next.splice(index + by, 0, row);
  rows.value = next;
}
</script>

<template>
  <div class="stack">
    <p v-if="problem" class="alert" role="alert">{{ problem }}</p>
    <ul class="groups" data-testid="run-groups">
      <li v-for="(row, i) in rows" :key="row.id ?? `new-${i}`">
        <input
          v-model="row.color"
          type="color"
          class="swatch"
          :aria-label="`${row.name || `Group ${i + 1}`} color`"
        />
        <input v-model="row.name" class="name" :aria-label="`Run group ${i + 1} name`" maxlength="30" />
        <input v-model="row.label" class="label" :aria-label="`${row.name || `Group ${i + 1}`} label`" maxlength="10" />
        <button class="icon-btn" type="button" :aria-label="`Move ${row.name} up`" :disabled="i === 0" @click="move(i, -1)">
          <ArrowUp :size="16" aria-hidden="true" />
        </button>
        <button class="icon-btn" type="button" :aria-label="`Move ${row.name} down`" :disabled="i === rows.length - 1" @click="move(i, 1)">
          <ArrowDown :size="16" aria-hidden="true" />
        </button>
        <button class="icon-btn" type="button" :aria-label="`Remove ${row.name}`" :disabled="rows.length === 1" @click="rows.splice(i, 1)">
          <Trash2 :size="16" aria-hidden="true" />
        </button>
      </li>
    </ul>
    <button v-if="rows.length < 20" class="btn add" type="button" @click="rows.push(blankRunGroup(rows))">
      <Plus :size="18" aria-hidden="true" /> Add run group
    </button>
  </div>
</template>

<style scoped>
.groups {
  display: grid;
  gap: var(--space-2);
  padding: 0;
  margin: 0;
  list-style: none;
}
.groups li {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}
.groups input:not(.swatch) {
  min-height: var(--tap-target);
  padding: var(--space-1) var(--space-2);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  background: var(--color-surface);
  color: var(--color-text);
}
.name {
  flex: 1 1 8rem;
  min-width: 0;
}
.label {
  width: 4rem;
}
.swatch {
  width: var(--tap-target);
  height: var(--tap-target);
  padding: 0;
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  background: none;
}
.add {
  justify-self: start;
}
</style>
