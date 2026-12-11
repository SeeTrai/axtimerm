<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!--
  The race-day Leaderboard. Public. In rm, an event's leaderboard was the season standings as of
  that event (rm routes.js `/event/leaderboard/:id`), and that's what volunteers and drivers mean
  by it, so this address opens the season standings as of this event. The points this one event
  earns are on Event points (`/points`), linked from the standings.
-->
<script setup>
import { onBeforeUnmount, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import * as seasonsApi from '../../api/seasons.js';
import EmptyState from '../../components/EmptyState.vue';
import { useEventPage } from '../../composables/useEventPage.js';

const route = useRoute();
const router = useRouter();
const { club, event, loading, error } = useEventPage();
// A slow seasons read must not pull the visitor back here after they've moved on.
let left = false;
onBeforeUnmount(() => {
  left = true;
});

watch(
  event,
  async (e) => {
    if (!e || !club.value) return;
    const short = club.value.shortName;
    try {
      const { items } = await seasonsApi.listSeasons(e.clubId);
      if (left || event.value?.id !== e.id) return;
      const year = items.find((s) => s.id === e.seasonId)?.year;
      // The board and class asked for (`?board=pax&class=SS`) come along. Without a season
      // year there are no standings to show: the event's own points instead.
      await router.replace(
        year
          ? {
              path: `/c/${short}/seasons/${year}/standings`,
              query: { ...route.query, asOf: String(e.id) },
            }
          : { path: `/c/${short}/events/${e.id}/points`, query: route.query },
      );
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
    }
  },
  { immediate: true },
);
</script>

<template>
  <section class="stack">
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="!error && (loading || event)" class="muted">Loading the leaderboard…</p>
    <EmptyState v-else-if="!error && !event" title="No event here" text="This event doesn’t exist or was deleted." />
  </section>
</template>
