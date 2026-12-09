<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Where an import starts (UI redesign, step 16): a card that takes a file from its button or
     dropped onto it. The button is a label around a real file input named by `label`, so the
     keyboard and screen readers reach the browser's own control. The input is emptied after each
     choice, so choosing the same file again (after a fix or a cancel) reads it again; the card
     shows the name instead. Emits `file` with the File chosen. -->
<script setup>
import { FileUp } from '@lucide/vue';
import { ref } from 'vue';

const props = defineProps({
  /** The input's name for screen readers and tests: "Spreadsheet file". */
  label: { type: String, required: true },
  button: { type: String, default: 'Choose a file…' },
  title: { type: String, required: true },
  /** The heading level of the title: 2 on a page, lower inside another card (the UI kit). */
  level: { type: Number, default: 2 },
  hint: { type: String, default: '' },
  accept: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
});
const emit = defineEmits(['file']);

const over = ref(false);
const chosen = ref('');

/** @param {Event} event */
function choose(event) {
  const input = /** @type {HTMLInputElement} */ (event.target);
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  chosen.value = file.name;
  emit('file', file);
}

/** @param {DragEvent} event */
function drop(event) {
  over.value = false;
  if (props.disabled) return;
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  chosen.value = file.name;
  emit('file', file);
}
</script>

<template>
  <section
    class="file-drop card"
    :aria-label="title"
    :class="{ over, disabled }"
    data-testid="file-drop"
    @dragenter.prevent="over = !disabled"
    @dragover.prevent="over = !disabled"
    @dragleave.self="over = false"
    @drop.prevent="drop"
  >
    <FileUp class="icon" :size="28" aria-hidden="true" />
    <component :is="`h${level}`" class="title">{{ title }}</component>
    <p v-if="hint" class="muted hint">{{ hint }}</p>
    <label class="btn btn-primary pick" :class="{ disabled }">
      <FileUp :size="18" aria-hidden="true" /> {{ button }}
      <input
        class="visually-hidden"
        type="file"
        :aria-label="label"
        :accept="accept"
        :disabled="disabled"
        @change="choose"
      />
    </label>
    <p class="muted drag-note" aria-hidden="true">or drop the file here</p>
    <p v-if="chosen" class="chosen" role="status">Chosen: <strong>{{ chosen }}</strong></p>
  </section>
</template>

<style scoped>
.file-drop {
  display: grid;
  gap: var(--space-2);
  justify-items: center;
  align-content: center;
  padding: var(--space-5) var(--space-4);
  border: var(--border-width) dashed var(--color-border);
  text-align: center;
}
.file-drop.over {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}
.file-drop.disabled {
  opacity: 0.6;
}
.icon {
  color: var(--color-accent);
}
.title,
.hint,
.chosen,
.drag-note {
  margin: 0;
}
.hint {
  max-width: 34rem;
}
.pick {
  cursor: pointer;
}
.pick.disabled {
  cursor: not-allowed;
}
/* The input itself is hidden, so its focus shows on the button around it. */
.pick:has(input:focus-visible) {
  outline: var(--focus-width) solid var(--color-focus);
  outline-offset: 2px;
}
.chosen {
  overflow-wrap: anywhere;
}
.drag-note {
  font-size: var(--font-size-1);
}
/* Touch screens have nothing to drag from. */
@media (pointer: coarse) {
  .drag-note {
    display: none;
  }
}
</style>
