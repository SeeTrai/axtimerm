<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError } from '../../api/client.js';
import * as eventsApi from '../../api/events.js';
import * as seasonsApi from '../../api/seasons.js';
import EmptyState from '../../components/EmptyState.vue';
import PageHeader from '../../components/PageHeader.vue';
import { fromEventForm, RUN_GROUP_COLORS, toEventForm } from '../../eventForm.js';
import { localDate } from '../../memberForm.js';
import { useClubsStore } from '../../stores/clubs.js';
import { useToastsStore } from '../../stores/toasts.js';
import EventFields from './event/EventFields.vue';
import RunGroupsEditor from './event/RunGroupsEditor.vue';

const route = useRoute();
const router = useRouter();
const clubs = useClubsStore();
const toasts = useToastsStore();
const club = computed(() => clubs.byShort(String(route.params.clubShort)));

const loading = ref(true);
const error = ref('');
/** @type {import('vue').Ref<import('../../api/seasons.js').Season[]>} */
const seasons = ref([]);
const form = reactive(toEventForm(null));
/** @type {import('vue').Ref<import('../../eventForm.js').RunGroupRow[]>} */
const runGroups = ref(
  ['Red', 'Blue', 'Green', 'Yellow', 'Orange', 'Purple', 'Cyan'].map((name, i) => ({
    name,
    color: RUN_GROUP_COLORS[i],
    label: String(i + 1),
  })),
);

onMounted(async () => {
  try {
    await clubs.load();
    if (!club.value) return;
    seasons.value = (await seasonsApi.listSeasons(club.value.id)).items;
    // This year's season if there is one, otherwise the newest.
    const today = localDate(new Date());
    const season =
      seasons.value.find((s) => String(s.year) === today.slice(0, 4)) ?? seasons.value[0];
    Object.assign(
      form,
      toEventForm(null, {
        seasonId: season?.id,
        conePenaltyMs: season?.conePenaltyMs ?? club.value.defaultConePenaltyMs,
        uniqueNumberPerClass: club.value.uniqueNumberPerClass,
        date: today,
      }),
    );
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    loading.value = false;
  }
});

// The cone penalty starts as the chosen season's. Changing the season moves it to the new season's
// unless it was typed in by hand (it no longer matches the old season's).
/** @param {string} seasonId */
const seasonPenalty = (seasonId) => {
  const ms =
    seasons.value.find((s) => String(s.id) === seasonId)?.conePenaltyMs ??
    club.value?.defaultConePenaltyMs ??
    2000;
  return String(ms / 1000);
};
watch(
  () => form.seasonId,
  (next, previous) => {
    if (form.conePenaltySeconds.trim() === seasonPenalty(previous)) {
      form.conePenaltySeconds = seasonPenalty(next);
    }
  },
);

const busy = ref(false);
const formError = ref('');
/** @type {import('vue').Ref<Record<string, string>>} */
const fields = ref({});

async function save() {
  const target = club.value;
  if (!target) return;
  const { body, errors } = fromEventForm(form);
  fields.value = errors;
  if (Object.keys(errors).length > 0) {
    formError.value = 'Please check the highlighted fields';
    return;
  }
  busy.value = true;
  formError.value = '';
  try {
    const { event } = await eventsApi.createEvent(target.id, { ...body, runGroups: runGroups.value });
    toasts.success(`Created ${event.name}`);
    await router.push(`/c/${target.shortName}/events/${event.id}`);
  } catch (err) {
    if (err instanceof ApiError && err.fields) fields.value = err.fields;
    formError.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="stack">
    <PageHeader title="New event" description="An autocross day: its date, season, sessions and run groups." />
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-else-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!club" title="No club here" text="There is no club with this address." />
    <EmptyState
      v-else-if="seasons.length === 0"
      title="Create a season first"
      text="Events belong to a season, which holds the classes and points rules."
    >
      <RouterLink class="btn btn-primary" :to="`/c/${club.shortName}/admin/seasons`">Seasons</RouterLink>
    </EmptyState>
    <form v-else class="form wide" novalidate @submit.prevent="save">
      <p v-if="formError" class="alert" role="alert">{{ formError }}</p>
      <EventFields :form="form" :fields="fields" :seasons="seasons" />
      <h2>Run groups</h2>
      <RunGroupsEditor v-model="runGroups" :fields="fields" />
      <div class="form-actions">
        <RouterLink class="btn" :to="`/c/${club.shortName}`">Cancel</RouterLink>
        <button class="btn btn-primary" type="submit" :disabled="busy">Create event</button>
      </div>
    </form>
  </section>
</template>

<style scoped>
.form.wide {
  max-width: 48rem;
}
</style>
