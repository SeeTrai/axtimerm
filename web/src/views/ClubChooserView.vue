<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Shown at / when the install has two or more clubs (one club redirects straight to it). -->
<script setup>
import { onMounted, ref } from 'vue';
import EmptyState from '../components/EmptyState.vue';
import { useAuthStore } from '../stores/auth.js';
import { useClubsStore } from '../stores/clubs.js';

const auth = useAuthStore();
const clubs = useClubsStore();
const error = ref('');

onMounted(async () => {
  try {
    await clubs.load();
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  }
});
</script>

<template>
  <section class="stack">
    <h1>AXti.me RM</h1>
    <p class="muted">Choose your club.</p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <ul class="clubs" data-testid="clubs">
      <li v-for="club in clubs.items" :key="club.id">
        <RouterLink class="card club" :to="`/c/${club.shortName}`">{{ club.name }}</RouterLink>
      </li>
    </ul>
    <EmptyState v-if="!error && clubs.items.length === 0" title="No clubs yet" />
    <p v-if="auth.can('clubs.create') || auth.can('backups.manage')" class="owner-links">
      <RouterLink v-if="auth.can('clubs.create')" class="btn" to="/clubs/new">Add a club</RouterLink>
      <RouterLink v-if="auth.can('backups.manage')" class="btn" to="/backups">Backups</RouterLink>
      <RouterLink v-if="auth.can('clubs.create')" class="btn" to="/import-rm">Import from RM 2</RouterLink>
      <RouterLink v-if="auth.can('clubs.create')" class="btn" to="/demo">Demo club</RouterLink>
    </p>
    <p><RouterLink to="/about">About this server</RouterLink></p>
  </section>
</template>

<style scoped>
.owner-links {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.clubs {
  display: grid;
  gap: var(--space-3);
  grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
  padding: 0;
  list-style: none;
}
.club {
  display: block;
  font-size: var(--font-size-3);
  font-weight: 600;
  color: var(--color-text);
  text-decoration: none;
}
.club:hover {
  border-color: var(--color-accent);
}
</style>
