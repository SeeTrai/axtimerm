<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- The club home's season standings links and phone QR code. The page puts this in its
     right-hand column on a wide screen and after the events list otherwise, so the reading and
     Tab order always match what is on screen. -->
<script setup>
import PhoneQrCard from '../../components/PhoneQrCard.vue';

defineProps({
  /** The club's short name, for its links. */
  shortName: { type: String, required: true },
  /** The club's seasons, newest first. */
  seasons: { type: Array, required: true },
  /** The lead event's page, or '' when there is none (then no QR code). */
  eventBase: { type: String, default: '' },
});
</script>

<template>
  <div class="extras">
    <section class="card panel" aria-labelledby="standings-heading" data-testid="standings-links">
      <h2 id="standings-heading">Season standings</h2>
      <p v-if="seasons.length === 0" class="muted">Standings appear once the club has a season.</p>
      <p v-else>
        <template v-for="(s, i) in seasons.slice(0, 3)" :key="s.id">
          <template v-if="i > 0"> · </template>
          <RouterLink :to="`/c/${shortName}/seasons/${s.year}/standings`">{{ s.year }}</RouterLink>
        </template>
      </p>
    </section>
    <PhoneQrCard v-if="eventBase" class="home-qr" :path="`${eventBase}/results`" title="Results on phones" />
  </div>
</template>

<style scoped>
.extras {
  display: grid;
  gap: var(--space-3);
}
.panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.panel h2 {
  font-size: var(--font-size-3);
}
/* A phone is already the phone: no code to scan. */
@media (max-width: 40rem) {
  .home-qr {
    display: none;
  }
}
</style>
