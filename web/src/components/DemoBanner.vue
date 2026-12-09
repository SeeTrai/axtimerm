<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Says so on every page of the demo club: its people, cars and times are made up. -->
<script setup>
import { FlaskConical } from '@lucide/vue';
import { computed, onMounted } from 'vue';
import { useCurrentClub } from '../composables/useCurrentClub.js';
import { useDemoStore } from '../stores/demo.js';

const club = useCurrentClub();
const demo = useDemoStore();
onMounted(() => demo.load().catch(() => {}));
const shown = computed(() => demo.isDemoClub(club.value?.id));
</script>

<template>
  <p v-if="shown" class="demo-banner" data-testid="demo-banner">
    <FlaskConical :size="16" aria-hidden="true" />
    <span>
      <strong>Demo club.</strong> Everyone and everything here is made up, so try anything.
      <RouterLink to="/demo">Demo logins, timer and removal</RouterLink>
    </span>
  </p>
</template>

<style scoped>
.demo-banner {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  padding: var(--space-1) var(--space-4);
  font-size: var(--font-size-1);
  color: var(--color-text);
  background: var(--color-surface);
  border-bottom: var(--border-width) solid var(--color-warn);
}
.demo-banner svg {
  flex: none;
  color: var(--color-warn);
}
</style>
