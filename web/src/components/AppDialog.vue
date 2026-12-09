<!-- SPDX-License-Identifier: AGPL-3.0-only -->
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
  /* Centered on the screen both ways. The browser does this for a modal <dialog> with
     `margin: auto`, but the reset in base.css (`* { margin: 0 }`) took it away and pinned every
     dialog to the top left corner. */
  inset: 0;
  margin: auto;
  width: min(32rem, calc(100vw - 2 * var(--space-4)));
  max-height: calc(100dvh - 2 * var(--space-4));
  overflow-y: auto;
  padding: var(--space-5);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-3);
  background: var(--color-surface);
  box-shadow: var(--shadow-2);
  color: var(--color-text);
}
.app-dialog::backdrop {
  background: var(--color-backdrop);
}
h2 {
  margin-top: 0;
}
</style>
