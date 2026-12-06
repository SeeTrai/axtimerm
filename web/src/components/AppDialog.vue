<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- A modal built on <dialog>: focus trapping, Escape and the backdrop come from the browser. -->
<script setup>
import { nextTick, ref, useId, watch } from 'vue';

defineProps({ title: { type: String, required: true } });
const open = defineModel('open', { type: Boolean, default: false });
/** @type {import('vue').Ref<HTMLDialogElement | null>} */
const dialog = ref(null);
const titleId = useId();

watch(
  open,
  async (value) => {
    await nextTick();
    const el = dialog.value;
    if (!el) return;
    if (value && !el.open) el.showModal();
    if (!value && el.open) el.close();
  },
  { immediate: true },
);
</script>

<template>
  <dialog ref="dialog" class="app-dialog" :aria-labelledby="titleId" @close="open = false">
    <h2 :id="titleId">{{ title }}</h2>
    <slot />
  </dialog>
</template>

<style scoped>
.app-dialog {
  width: min(32rem, calc(100vw - 2 * var(--space-4)));
  padding: var(--space-5);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-2);
  background: var(--color-surface);
  color: var(--color-text);
}
.app-dialog::backdrop {
  background: var(--color-backdrop);
}
h2 {
  margin-top: 0;
}
</style>
