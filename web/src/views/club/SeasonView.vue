<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<script setup>
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import * as seasonsApi from '../../api/seasons.js';
import EmptyState from '../../components/EmptyState.vue';
import PageHeader from '../../components/PageHeader.vue';
import { useClubsStore } from '../../stores/clubs.js';
import { useConfirmStore } from '../../stores/confirm.js';
import { useToastsStore } from '../../stores/toasts.js';
import ClassesEditor from './season/ClassesEditor.vue';
import PointsTablesEditor from './season/PointsTablesEditor.vue';
import SeasonSettingsForm from './season/SeasonSettingsForm.vue';

const route = useRoute();
const router = useRouter();
const clubs = useClubsStore();
const confirm = useConfirmStore();
const toasts = useToastsStore();

const club = computed(() => clubs.byShort(String(route.params.clubShort)));
const year = computed(() => Number(route.params.year));
const loading = ref(true);
const error = ref('');
/** @type {import('vue').Ref<import('../../api/seasons.js').Season | null>} */
const season = ref(null);
/** @type {import('vue').Ref<import('../../api/seasons.js').SeasonClass[]>} */
const classes = ref([]);
/** @type {import('vue').Ref<import('../../api/seasons.js').PointsTables>} */
const pointsTables = ref({ class: [], pax: [] });

// Route changes can overlap a slow load; only the newest load may write its results.
let loadCount = 0;
async function load() {
  const count = ++loadCount;
  const wantedYear = year.value;
  loading.value = true;
  error.value = '';
  season.value = null;
  try {
    await clubs.load();
    const target = club.value;
    if (count !== loadCount || !target) return;
    const { items } = await seasonsApi.listSeasons(target.id);
    const found = items.find((s) => s.year === wantedYear) ?? null;
    if (count !== loadCount || !found) return;
    const [classList, points] = await Promise.all([
      seasonsApi.listClasses(found.id),
      seasonsApi.getPointsTables(found.id),
    ]);
    if (count !== loadCount) return;
    season.value = found;
    classes.value = classList.items;
    pointsTables.value = points.pointsTables;
  } catch (err) {
    if (count === loadCount) error.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (count === loadCount) loading.value = false;
  }
}
watch(() => [route.params.clubShort, route.params.year], load, { immediate: true });

const recalculating = ref(false);
/** Rescores every event of the season, after its points tables or settings changed (P7.2). */
async function recalc() {
  const target = season.value;
  if (!target || recalculating.value) return;
  const ok = await confirm.ask({
    title: `Recalculate the ${target.year} standings?`,
    message:
      'Every event of the season is scored again with the current classes, points tables and settings. Results that already match don’t change, and events with settled results keep them.',
    confirmLabel: 'Recalculate',
  });
  if (!ok) return;
  recalculating.value = true;
  try {
    const done = await seasonsApi.recalcSeason(target.id);
    const kept = done.settled > 0 ? `, kept ${done.settled} with settled results` : '';
    toasts.success(`Recalculated ${done.events} ${done.events === 1 ? 'event' : 'events'}${kept}`);
  } catch (err) {
    toasts.error(err);
  } finally {
    recalculating.value = false;
  }
}

async function remove() {
  const target = season.value;
  if (!target || !club.value) return;
  const ok = await confirm.ask({
    title: `Delete the ${target.year} season?`,
    message: 'Its classes and points tables are deleted too. This can’t be undone.',
    confirmLabel: 'Delete season',
    danger: true,
  });
  if (!ok) return;
  try {
    await seasonsApi.deleteSeason(target.id);
    toasts.success(`Deleted the ${target.year} season`);
    await router.push(`/c/${club.value.shortName}/admin/seasons`);
  } catch (err) {
    toasts.error(err);
  }
}
</script>

<template>
  <section class="stack">
    <PageHeader :title="`${year} season`">
      <template #description>
        <RouterLink v-if="club" :to="`/c/${club.shortName}/admin/seasons`">All seasons</RouterLink>
      </template>
      <template v-if="season" #actions>
        <button class="btn btn-danger" type="button" @click="remove">Delete season</button>
      </template>
    </PageHeader>

    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-else-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!season" title="No such season" text="This club has no season for that year.">
      <RouterLink v-if="club" class="btn" :to="`/c/${club.shortName}/admin/seasons`">All seasons</RouterLink>
    </EmptyState>
    <template v-else>
      <div class="season-top">
        <section class="card stack" aria-labelledby="settings-title">
          <h2 id="settings-title">Settings</h2>
          <SeasonSettingsForm :season="season" @saved="season = $event" />
        </section>
        <section class="card stack" aria-labelledby="standings-title">
          <h2 id="standings-title">Standings</h2>
          <p class="muted">Standings update by themselves as events are scored. After changing the points tables or settings, recalculate to apply them to past events.</p>
          <div class="form-actions">
            <RouterLink v-if="club" class="btn" :to="`/c/${club.shortName}/seasons/${season.year}/standings`">View standings</RouterLink>
            <button class="btn" type="button" :disabled="recalculating" data-testid="recalc" @click="recalc">{{ recalculating ? 'Recalculating…' : 'Recalculate standings' }}</button>
          </div>
        </section>
      </div>
      <section class="card stack" aria-labelledby="classes-title">
        <h2 id="classes-title">Classes <span class="muted count">({{ classes.length }})</span></h2>
        <ClassesEditor :season-id="season.id" :classes="classes" @saved="classes = $event" />
      </section>
      <section class="card stack" aria-labelledby="points-title">
        <h2 id="points-title">Points tables</h2>
        <PointsTablesEditor :season-id="season.id" :tables="pointsTables" @saved="pointsTables = $event" />
      </section>
    </template>
  </section>
</template>

<style scoped>
/* Settings with the standings beside them on a laptop; stacked on tablets and phones. */
.season-top {
  display: grid;
  gap: var(--space-4);
  align-items: start;
}
@media (min-width: 75rem) {
  .season-top {
    grid-template-columns: minmax(0, 1fr) minmax(16rem, 22rem);
  }
}
.count {
  font-size: var(--font-size-2);
  font-weight: 400;
}
</style>
