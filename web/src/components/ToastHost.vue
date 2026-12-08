<!-- SPDX-License-Identifier: GPL-3.0-only -->
<script setup>
import { CircleAlert, CircleCheck, Info, X } from '@lucide/vue';
import { useToastsStore } from '../stores/toasts.js';

const toasts = useToastsStore();
const ICONS = { info: Info, success: CircleCheck, error: CircleAlert };
</script>

<template>
  <!-- Always in the DOM so screen readers announce toasts as they're added. -->
  <div class="toast-host" aria-live="polite" data-testid="toasts">
    <div
      v-for="toast in toasts.items"
      :key="toast.id"
      class="toast"
      :class="`toast-${toast.kind}`"
      :role="toast.kind === 'error' ? 'alert' : 'status'"
    >
      <component :is="ICONS[toast.kind]" :size="18" aria-hidden="true" />
      <span class="toast-message">{{ toast.message }}</span>
      <button
        v-if="toast.action"
        class="btn toast-action"
        type="button"
        @click="toasts.dismiss(toast.id); toast.action.run()"
      >
        {{ toast.action.label }}
      </button>
      <button class="icon-btn" type="button" aria-label="Dismiss" @click="toasts.dismiss(toast.id)">
        <X :size="16" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.toast-host {
  position: fixed;
  z-index: 50;
  inset-inline: 0;
  bottom: calc(var(--space-4) + var(--bottom-nav-height, 0px));
  display: grid;
  justify-items: center;
  gap: var(--space-2);
  padding-inline: var(--space-4);
  pointer-events: none;
}
.toast {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: min(28rem, 100%);
  padding: var(--space-2) var(--space-2) var(--space-2) var(--space-3);
  border: var(--border-width) solid var(--color-border);
  border-left: 4px solid var(--color-focus);
  border-radius: var(--radius-2);
  background: var(--color-surface);
  box-shadow: var(--shadow-2);
  pointer-events: auto;
}
.toast-success {
  border-left-color: var(--color-ok);
}
.toast-error {
  border-left-color: var(--color-danger);
}
.toast-message {
  flex: 1;
  /* Long unbroken text (a 40-character username) wraps instead of pushing Dismiss away. */
  min-width: 0;
  overflow-wrap: anywhere;
}
/* Printed pages (PIN cards, printables) show only their own content. */
@media print {
  .toast-host {
    display: none;
  }
}
</style>
