<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<script setup>
import { CalendarPlus } from '@lucide/vue';
import { computed, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError } from '../../api/client.js';
import * as seasonsApi from '../../api/seasons.js';
import AppDialog from '../../components/AppDialog.vue';
import EmptyState from '../../components/EmptyState.vue';
import FormField from '../../components/FormField.vue';
import PageHeader from '../../components/PageHeader.vue';
import SelectField from '../../components/SelectField.vue';
import { useClubsStore } from '../../stores/clubs.js';
import { useToastsStore } from '../../stores/toasts.js';

const route = useRoute();
const router = useRouter();
const clubs = useClubsStore();
const toasts = useToastsStore();

const club = computed(() => clubs.byShort(String(route.params.clubShort)));
const loading = ref(true);
const error = ref('');
/** @type {import('vue').Ref<import('../../api/seasons.js').Season[]>} */
const seasons = ref([]);
/** @type {import('vue').Ref<import('../../api/seasons.js').ClassPreset[]>} */
const presets = ref([]);

// Switching clubs can overlap a slow load; only the newest load may write its results, and the
// old club's seasons are cleared at once so they never show under the new club.
let loadCount = 0;
async function load() {
  const count = ++loadCount;
  loading.value = true;
  error.value = '';
  seasons.value = [];
  try {
    await clubs.load();
    const target = club.value;
    if (count !== loadCount || !target) return;
    const [list, presetList] = await Promise.all([
      seasonsApi.listSeasons(target.id),
      seasonsApi.listClassPresets(),
    ]);
    if (count !== loadCount) return;
    seasons.value = list.items;
    presets.value = presetList.items;
  } catch (err) {
    if (count === loadCount) error.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (count === loadCount) loading.value = false;
  }
}
watch(() => route.params.clubShort, load, { immediate: true });

const POINTS_METHODS = { table: 'Points table', besttimediffpct: 'Best time %' };

// New season
const adding = ref(false);
const busy = ref(false);
const formError = ref('');
/** @type {import('vue').Ref<Record<string, string>>} */
const fields = ref({});
const draft = reactive({ year: '', startFrom: 'preset', preset: '', copyFrom: '' });

const presetOptions = computed(() =>
  presets.value.map((p) => ({ value: p.id, label: `${p.name} (${p.classCount} classes)` })),
);
const seasonOptions = computed(() =>
  seasons.value.map((s) => ({ value: String(s.id), label: String(s.year) })),
);

function startAdd() {
  const newest = seasons.value[0];
  Object.assign(draft, {
    year: String(newest ? newest.year + 1 : new Date().getFullYear()),
    // Copying last year keeps a club's own class tweaks; a first season starts from a preset.
    startFrom: newest ? 'copy' : presets.value.length > 0 ? 'preset' : 'blank',
    preset: presets.value[0]?.id ?? '',
    copyFrom: newest ? String(newest.id) : '',
  });
  formError.value = '';
  fields.value = {};
  adding.value = true;
}

async function saveNew() {
  const target = club.value;
  if (!target) return;
  if (!/^\d{4}$/.test(draft.year.trim())) {
    fields.value = { year: 'Enter a four-digit year' };
    return;
  }
  /** @type {{ year: number, preset?: string, copyFromSeasonId?: number }} */
  const body = { year: Number(draft.year) };
  if (draft.startFrom === 'preset') body.preset = draft.preset;
  if (draft.startFrom === 'copy') body.copyFromSeasonId = Number(draft.copyFrom);
  busy.value = true;
  formError.value = '';
  fields.value = {};
  try {
    const { season } = await seasonsApi.createSeason(target.id, body);
    adding.value = false;
    toasts.success(`Created the ${season.year} season`);
    await router.push(`/c/${target.shortName}/admin/seasons/${season.year}`);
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
    <PageHeader title="Seasons" description="Each season has its own classes, PAX indexes and points tables.">
      <template v-if="club" #actions>
        <button class="btn btn-primary" type="button" @click="startAdd">
          <CalendarPlus :size="18" aria-hidden="true" /> New season
        </button>
      </template>
    </PageHeader>

    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-else-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!club" title="No club here" text="There is no club with this address." />
    <EmptyState
      v-else-if="seasons.length === 0"
      title="No seasons yet"
      text="Create a season to set up its classes and points before the first event."
    />

    <table v-else class="seasons" data-testid="seasons">
      <thead>
        <tr>
          <th scope="col">Season</th>
          <th scope="col">Cone penalty</th>
          <th scope="col">Planned events</th>
          <th scope="col">Class points</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="season in seasons" :key="season.id">
          <th scope="row">
            <RouterLink :to="`/c/${club.shortName}/admin/seasons/${season.year}`">{{ season.year }}</RouterLink>
          </th>
          <td>{{ season.conePenaltyMs / 1000 }} s</td>
          <td>{{ season.totalEvents || '—' }}</td>
          <td>{{ POINTS_METHODS[season.classPointsMethod] }}</td>
        </tr>
      </tbody>
    </table>

    <AppDialog v-model:open="adding" title="New season">
      <form class="form" novalidate @submit.prevent="saveNew">
        <p v-if="formError" class="alert" role="alert">{{ formError }}</p>
        <FormField v-model="draft.year" label="Year" :error="fields.year" required />
        <fieldset class="choice">
          <legend>Classes</legend>
          <label v-if="seasons.length > 0">
            <input v-model="draft.startFrom" type="radio" value="copy" />
            Copy another season (classes, points tables and settings)
          </label>
          <label v-if="presets.length > 0">
            <input v-model="draft.startFrom" type="radio" value="preset" />
            Start from a built-in class list
          </label>
          <label>
            <input v-model="draft.startFrom" type="radio" value="blank" />
            Start empty
          </label>
        </fieldset>
        <SelectField
          v-if="draft.startFrom === 'copy'"
          v-model="draft.copyFrom"
          label="Season to copy"
          :options="seasonOptions"
          :error="fields.copyFromSeasonId"
        />
        <SelectField
          v-if="draft.startFrom === 'preset'"
          v-model="draft.preset"
          label="Class list"
          :options="presetOptions"
          :error="fields.preset"
        />
        <div class="form-actions">
          <button class="btn" type="button" @click="adding = false">Cancel</button>
          <button class="btn btn-primary" type="submit" :disabled="busy">Create season</button>
        </div>
      </form>
    </AppDialog>
  </section>
</template>

<style scoped>
.seasons {
  width: 100%;
  border-collapse: collapse;
}
.seasons th,
.seasons td {
  padding: var(--space-2) var(--space-3);
  border-bottom: var(--border-width) solid var(--color-border);
  text-align: left;
}
.choice {
  display: grid;
  gap: var(--space-2);
  border: 0;
  padding: 0;
}
.choice legend {
  font-weight: 600;
  margin-bottom: var(--space-1);
}
</style>
