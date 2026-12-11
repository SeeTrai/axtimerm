<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<script setup>
import { FileUp, Trash2 } from '@lucide/vue';
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError } from '../../api/client.js';
import * as eventsApi from '../../api/events.js';
import * as seasonsApi from '../../api/seasons.js';
import AppDialog from '../../components/AppDialog.vue';
import EmptyState from '../../components/EmptyState.vue';
import FormField from '../../components/FormField.vue';
import PageHeader from '../../components/PageHeader.vue';
import { changedFields, fromEventForm, toEventForm, toRunGroupRows } from '../../eventForm.js';
import { useClubsStore } from '../../stores/clubs.js';
import { useConfirmStore } from '../../stores/confirm.js';
import { useToastsStore } from '../../stores/toasts.js';
import EventFields from './event/EventFields.vue';
import MultiDayCard from './event/MultiDayCard.vue';
import RunGroupsEditor from './event/RunGroupsEditor.vue';

const route = useRoute();
const router = useRouter();
const clubs = useClubsStore();
const confirm = useConfirmStore();
const toasts = useToastsStore();
const club = computed(() => clubs.byShort(String(route.params.clubShort)));
const homePath = computed(() => `/c/${route.params.clubShort}/events/${route.params.id}`);

const loading = ref(true);
const error = ref('');
/** @type {import('vue').Ref<import('../../api/events.js').Event | null>} */
const event = ref(null);
/** @type {import('vue').Ref<import('../../api/seasons.js').Season[]>} */
const seasons = ref([]);
const form = reactive(toEventForm(null));
/** @type {import('vue').Ref<import('../../eventForm.js').RunGroupRow[]>} */
const runGroups = ref([]);
const savedGroups = ref('[]');
const groupsDirty = computed(() => JSON.stringify(runGroups.value) !== savedGroups.value);

// The settings form and the run group editor are saved separately, so each is only reset from
// the server after its own save (or a fresh load); the other keeps its unsaved draft.
/** @param {import('../../api/events.js').Event} value */
function showSettings(value) {
  Object.assign(form, toEventForm(value));
}
/** @param {import('../../api/events.js').Event} value */
function showGroups(value) {
  runGroups.value = toRunGroupRows(value.runGroups ?? []);
  savedGroups.value = JSON.stringify(runGroups.value);
}

async function load() {
  loading.value = true;
  error.value = '';
  event.value = null;
  try {
    await clubs.load();
    const { event: found } = await eventsApi.getEvent(Number(route.params.id));
    if (found.clubId !== club.value?.id) return;
    seasons.value = (await seasonsApi.listSeasons(found.clubId)).items;
    event.value = found;
    showSettings(found);
    showGroups(found);
  } catch (err) {
    if (!(err instanceof ApiError && err.status === 404)) {
      error.value = err instanceof Error ? err.message : String(err);
    }
  } finally {
    loading.value = false;
  }
}
onMounted(load);
watch(() => [route.params.clubShort, route.params.id], load);

const busy = ref(false);
const formError = ref('');
/** @type {import('vue').Ref<Record<string, string>>} */
const fields = ref({});

/** @param {unknown} err */
function showError(err) {
  if (err instanceof ApiError && err.fields) fields.value = err.fields;
  formError.value = err instanceof Error ? err.message : String(err);
}

async function saveSettings() {
  const current = event.value;
  if (!current) return;
  const { body, errors } = fromEventForm(form);
  fields.value = errors;
  if (Object.keys(errors).length > 0) {
    formError.value = 'Please check the highlighted fields';
    return;
  }
  const changes = changedFields(current, body);
  if (Object.keys(changes).length === 0) {
    toasts.success('Nothing to save');
    return;
  }
  busy.value = true;
  formError.value = '';
  try {
    const saved = (await eventsApi.updateEvent(current.id, changes)).event;
    event.value = saved;
    showSettings(saved);
    toasts.success('Event saved');
  } catch (err) {
    showError(err);
  } finally {
    busy.value = false;
  }
}

async function saveGroups() {
  const current = event.value;
  if (!current) return;
  busy.value = true;
  fields.value = {};
  try {
    const { items } = await eventsApi.replaceRunGroups(current.id, runGroups.value);
    const saved = { ...(event.value ?? current), runGroups: items };
    event.value = saved;
    showGroups(saved);
    toasts.success('Run groups saved');
  } catch (err) {
    showError(err);
  } finally {
    busy.value = false;
  }
}

// Course map
const mapError = ref('');
/** @param {Event} e */
async function chooseMap(e) {
  const input = /** @type {HTMLInputElement} */ (e.target);
  const file = input.files?.[0];
  const current = event.value;
  if (!file || !current) return;
  mapError.value = '';
  if (file.size > 10 * 1024 * 1024) {
    mapError.value = 'That file is over 10 MB.';
    input.value = '';
    return;
  }
  busy.value = true;
  try {
    const { hasCourseMap, courseMapIsPdf } = (await eventsApi.uploadCourseMap(current.id, file))
      .event;
    if (event.value) event.value = { ...event.value, hasCourseMap, courseMapIsPdf };
    toasts.success('Course map saved');
  } catch (err) {
    mapError.value =
      err instanceof ApiError && err.fields?.file ? err.fields.file : String(err instanceof Error ? err.message : err);
  } finally {
    busy.value = false;
    input.value = '';
  }
}
async function removeMap() {
  const current = event.value;
  if (!current) return;
  const ok = await confirm.ask({
    title: 'Remove the course map?',
    message: 'Drivers will no longer see it.',
    confirmLabel: 'Remove map',
    danger: true,
  });
  if (!ok) return;
  try {
    await eventsApi.deleteCourseMap(current.id);
    if (event.value) event.value = { ...event.value, hasCourseMap: false, courseMapIsPdf: false };
    toasts.success('Course map removed');
  } catch (err) {
    toasts.error(err);
  }
}

// Delete: the name is typed again, as the API asks.
const deleting = ref(false);
const confirmName = ref('');
const deleteError = ref('');
function startDelete() {
  confirmName.value = '';
  deleteError.value = '';
  deleting.value = true;
}
async function remove() {
  const current = event.value;
  if (!current || !club.value) return;
  try {
    await eventsApi.deleteEvent(current.id, confirmName.value.trim());
    deleting.value = false;
    toasts.success(`Deleted ${current.name}`);
    await router.push(`/c/${club.value.shortName}`);
  } catch (err) {
    deleteError.value = err instanceof Error ? err.message : String(err);
  }
}
</script>

<template>
  <section class="stack">
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-else-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <PageHeader title="Setup" :back="homePath" :back-label="event.name">
        <template #actions>
          <button class="btn btn-danger" type="button" @click="startDelete">
            <Trash2 :size="18" aria-hidden="true" /> Delete event
          </button>
        </template>
      </PageHeader>

      <div class="setup-grid">
      <form class="form card settings" novalidate @submit.prevent="saveSettings">
        <p v-if="formError" class="alert" role="alert">{{ formError }}</p>
        <EventFields :form="form" :fields="fields" :seasons="seasons" />
        <div class="form-actions">
          <button class="btn btn-primary" type="submit" :disabled="busy">Save event</button>
        </div>
      </form>

      <div class="setup-side">
      <section class="stack card">
        <h2>Run groups</h2>
        <p class="muted">Groups of drivers that run together. Drivers in a removed group are left without one.</p>
        <RunGroupsEditor v-model="runGroups" :fields="fields" />
        <div class="form-actions">
          <span v-if="groupsDirty" class="muted">Unsaved changes</span>
          <button class="btn btn-primary" type="button" :disabled="busy || !groupsDirty" @click="saveGroups">
            Save run groups
          </button>
        </div>
      </section>

      <section class="stack card">
        <h2>Course map</h2>
        <p v-if="event.hasCourseMap">
          <a :href="eventsApi.courseMapUrl(event.id)" target="_blank" rel="noopener">Open the course map</a>
        </p>
        <p v-else class="muted">No course map yet. PNG, JPEG, WebP or PDF, up to 10 MB.</p>
        <p v-if="mapError" class="alert" role="alert">{{ mapError }}</p>
        <div class="form-actions">
          <label class="btn file-btn">
            <FileUp :size="18" aria-hidden="true" />
            {{ event.hasCourseMap ? 'Replace course map' : 'Upload course map' }}
            <input
              class="visually-hidden"
              type="file"
              accept="image/png,image/jpeg,image/webp,application/pdf"
              :disabled="busy"
              @change="chooseMap"
            />
          </label>
          <button v-if="event.hasCourseMap" class="btn" type="button" @click="removeMap">Remove</button>
        </div>
      </section>

      <MultiDayCard :event="event" :club-short="String(route.params.clubShort)" />
      </div>
      </div>

      <AppDialog v-model:open="deleting" :title="`Delete ${event.name}?`">
        <form class="form" novalidate @submit.prevent="remove">
          <p>Its registrations, runs and results are deleted too. This can’t be undone.</p>
          <p v-if="deleteError" class="alert" role="alert">{{ deleteError }}</p>
          <FormField v-model="confirmName" label="Type the event’s name to confirm" autocomplete="off" />
          <div class="form-actions">
            <button class="btn" type="button" @click="deleting = false">Cancel</button>
            <button class="btn btn-danger" type="submit" :disabled="confirmName.trim() !== event.name">
              Delete event
            </button>
          </div>
        </form>
      </AppDialog>
    </template>
  </section>
</template>

<style scoped>
/* UI redesign step 9: the settings in one card, run groups and the course map beside it on a
   laptop (under it on a tablet or phone). */
.setup-grid {
  display: grid;
  gap: var(--space-4);
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
}
.settings {
  max-width: none;
}
.setup-side {
  display: grid;
  gap: var(--space-4);
}
.setup-side h2 {
  font-size: var(--font-size-3);
}
@media (min-width: 75rem) {
  .setup-grid {
    grid-template-columns: minmax(0, 1fr) minmax(22rem, 30rem);
  }
}
.file-btn {
  cursor: pointer;
}
.file-btn:focus-within {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}
</style>
