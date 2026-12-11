<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Star a class on a leaderboard card so it comes first on this device. -->
<script setup>
import { Star } from '@lucide/vue';

defineProps({
  name: { type: String, required: true },
  starred: { type: Boolean, default: false },
});
defineEmits(['toggle']);
</script>

<template>
  <button
    class="icon-btn class-star"
    type="button"
    :aria-pressed="starred"
    :aria-label="starred ? `Unstar ${name}` : `Star ${name}`"
    :title="starred ? 'Starred: shown first on this device' : 'Star to show first on this device'"
    @click="$emit('toggle', name)"
  >
    <Star :size="20" aria-hidden="true" :fill="starred ? 'currentColor' : 'none'" />
  </button>
</template>

<style scoped>
.class-star[aria-pressed='true'] {
  color: var(--color-accent);
}
</style>
