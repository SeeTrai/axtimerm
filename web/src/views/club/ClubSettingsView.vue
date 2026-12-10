<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<script setup>
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError } from '../../api/client.js';
import { getClub, updateClub } from '../../api/clubs.js';
import { fromClubForm, toClubForm } from '../../clubForm.js';
import ClubForm from '../../components/ClubForm.vue';
import EmptyState from '../../components/EmptyState.vue';
import LiveConnectCard from '../../components/LiveConnectCard.vue';
import MsrCard from '../../components/MsrCard.vue';
import PageHeader from '../../components/PageHeader.vue';
import { useClubsStore } from '../../stores/clubs.js';
import { useToastsStore } from '../../stores/toasts.js';

const route = useRoute();
const router = useRouter();
const clubs = useClubsStore();
const toasts = useToastsStore();

const summary = computed(() => clubs.byShort(String(route.params.clubShort)));
const form = ref(toClubForm());
const loading = ref(true);
const busy = ref(false);
const error = ref('');
/** @type {import('vue').Ref<Record<string, string>>} */
const fields = ref({});
/** The club whose settings are in the form; null until they have loaded. */
/** @type {import('vue').Ref<number | null>} */
const loadedId = ref(null);
/** Ignores a slow response for a club the page has already left. */
let loadCount = 0;

// The form only shows once this club's own settings have loaded, so a failed or stale load can
// never be saved over the real settings. Reloads when the router reuses the page for another club.
async function load() {
  const count = ++loadCount;
  loading.value = true;
  loadedId.value = null;
  error.value = '';
  fields.value = {};
  try {
    await clubs.load();
    const target = summary.value;
    if (!target) return;
    const { club } = await getClub(target.id);
    if (count !== loadCount) return;
    form.value = toClubForm(club);
    stations.value = (club.workerStations ?? []).join('\n');
    loadedId.value = club.id;
  } catch (err) {
    if (count === loadCount) error.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (count === loadCount) loading.value = false;
  }
}

watch(() => route.params.clubShort, load, { immediate: true });

// Worker stations (P3.7): one per line. An empty list goes back to the standard list.
const stations = ref('');
const stationsBusy = ref(false);
const stationsError = ref('');
async function saveStations() {
  const target = summary.value;
  if (!target || loadedId.value !== target.id) return;
  stationsBusy.value = true;
  stationsError.value = '';
  try {
    const workerStations = stations.value.split('\n').filter((line) => line.trim() !== '');
    const { club } = await updateClub(target.id, { workerStations });
    stations.value = (club.workerStations ?? []).join('\n');
    toasts.success('Worker stations saved');
  } catch (err) {
    stationsError.value = err instanceof Error ? err.message : String(err);
  } finally {
    stationsBusy.value = false;
  }
}

async function save() {
  const target = summary.value;
  if (!target || loadedId.value !== target.id) return;
  error.value = '';
  const { body, fields: problems } = fromClubForm(form.value);
  fields.value = problems;
  if (Object.keys(problems).length > 0) return;
  busy.value = true;
  try {
    const { club } = await updateClub(target.id, body);
    form.value = toClubForm(club);
    loadedId.value = club.id;
    await clubs.load({ force: true });
    toasts.success('Club settings saved');
    // A new short name changes this page's address.
    if (club.shortName !== route.params.clubShort) {
      await router.replace({ name: 'club-settings', params: { clubShort: club.shortName } });
    }
  } catch (err) {
    if (err instanceof ApiError && err.fields) fields.value = err.fields;
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="stack">
    <PageHeader title="Club settings" />
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!summary" title="No club here" text="There is no club with this address." />
    <p v-else-if="loadedId !== summary.id">
      <button class="btn" type="button" @click="load">Try again</button>
    </p>
    <div v-else class="settings-grid">
      <ClubForm v-model="form" class="card" :fields="fields" :busy="busy" submit-label="Save" @submit="save">
        <template #actions>
          <RouterLink class="btn" :to="`/c/${summary.shortName}`">Back to club</RouterLink>
        </template>
      </ClubForm>
      <form class="form card" novalidate @submit.prevent="saveStations">
        <h2>Worker stations</h2>
        <p class="muted">The jobs volunteers sign up for at worker check-in, one per line. Leave it empty to use the standard list.</p>
        <p v-if="stationsError" class="alert" role="alert">{{ stationsError }}</p>
        <div class="field">
          <label for="worker-stations">Stations</label>
          <textarea id="worker-stations" v-model="stations" rows="10" autocomplete="off" />
        </div>
        <div class="form-actions">
          <button class="btn btn-primary" type="submit" :disabled="stationsBusy">Save stations</button>
        </div>
      </form>
      <LiveConnectCard :club-id="summary.id" />
      <MsrCard :club-id="summary.id" />
    </div>
  </section>
</template>

<style scoped>
.field {
  display: grid;
  gap: var(--space-1);
}
.field label {
  font-weight: 600;
}
/* The club form and the stations sit side by side as cards once there is room (UI redesign,
   step 11), instead of one narrow column down the left of a laptop screen. */
.settings-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 22rem), 32rem));
  gap: var(--space-4);
  align-items: start;
}
.settings-grid > .form {
  max-width: none;
}
textarea {
  width: 100%;
  padding: var(--space-2);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
}
</style>

