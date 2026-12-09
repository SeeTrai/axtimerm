<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<script setup>
import { computed, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useConfirmStore } from '../stores/confirm.js';
import AppDialog from './AppDialog.vue';

const confirm = useConfirmStore();
const route = useRoute();

// A question belongs to the page that asked it. Leaving the page cancels it, so a confirm can
// never act for a page that is gone.
watch(
  () => route.fullPath,
  () => {
    if (confirm.current) confirm.answer(false);
  },
);
const open = computed({
  get: () => confirm.current !== null,
  set: (value) => {
    if (!value && confirm.current) confirm.answer(false);
  },
});
</script>

<template>
  <AppDialog v-model:open="open" :title="confirm.current?.title ?? ''">
    <div class="stack">
      <p>{{ confirm.current?.message }}</p>
      <div class="form-actions">
        <button class="btn" type="button" @click="confirm.answer(false)">Cancel</button>
        <button
          class="btn"
          :class="confirm.current?.danger ? 'btn-danger' : 'btn-primary'"
          type="button"
          @click="confirm.answer(true)"
        >
          {{ confirm.current?.confirmLabel ?? 'OK' }}
        </button>
      </div>
    </div>
  </AppDialog>
</template>
