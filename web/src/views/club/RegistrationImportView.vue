<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Import an event's registrations from a spreadsheet (a MotorsportReg or similar export), or
     straight from MotorsportReg when the club turned it on (P11.2): choose a file or an MSR
     event, check the columns, see what each row will do, then import. Nothing is saved until
     "Register". -->
<script setup>
import { Upload } from '@lucide/vue';
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError } from '../../api/client.js';
import * as eventsApi from '../../api/events.js';
import * as msrApi from '../../api/msr.js';
import * as participantsApi from '../../api/participants.js';
import FileDrop from '../../components/FileDrop.vue';
import MsrEventPicker from '../../components/MsrEventPicker.vue';
import PageHeader from '../../components/PageHeader.vue';
import { useToastsStore } from '../../stores/toasts.js';

/** The API takes JSON bodies up to 1 MB. */
const MAX_FILE_BYTES = 1_000_000;

const route = useRoute();
const router = useRouter();
const toasts = useToastsStore();
const eventId = computed(() => Number(route.params.id));
const listPath = computed(
  () => `/c/${route.params.clubShort}/events/${route.params.id}/registration`,
);

const eventName = ref('');
const fileName = ref('');
const msrOn = ref(false);
// While MotorsportReg is paused (until it is checked against MSR's current API) the card shows
// greyed out with a note instead.
const msrPaused = ref(false);
/** Cancelled or waitlisted MSR registrations left out of the last MSR entries. */
const msrNotComing = ref(0);
const csv = ref('');
/** @type {import('vue').Ref<import('../../api/participants.js').RegImportPreview | null>} */
const preview = ref(null);
/** @type {import('vue').Ref<string[]>} */
const mapping = ref([]);
const createMembers = ref(true);
const updateMemberCars = ref(true);
const busy = ref(false);
const error = ref('');
const mappingError = ref('');
// Every file read and preview takes a new number; a reply for an older one is ignored, so a slow
// response can't pair one file's text with another file's preview, or an old mapping with a new one.
let generation = 0;
// True only while the shown preview is for the current file and mapping and has nothing missing.
// Register needs it, so what gets registered is always what the person just saw.
const previewFresh = ref(false);

onMounted(async () => {
  try {
    eventName.value = (await eventsApi.getEvent(eventId.value)).event.name;
  } catch {
    // The back link just says "Registration" then.
  }
  try {
    const msr = await msrApi.getEventMsr(eventId.value);
    msrPaused.value = msr.enabled === false;
    msrOn.value = msr.on && !msrPaused.value;
  } catch {
    // No MotorsportReg section then; the file import works the same.
  }
});

const fieldOptions = computed(() => [
  { value: '', label: '— Don’t import —' },
  ...(preview.value?.fields ?? []).map((f) => ({ value: f.id, label: f.label })),
]);
const toRegister = computed(() => preview.value?.counts.register ?? 0);

/** @param {unknown} err */
function showError(err) {
  if (err instanceof ApiError && err.fields?.mapping) mappingError.value = err.fields.mapping;
  else if (err instanceof ApiError && err.fields?.csv) error.value = err.fields.csv;
  else error.value = String(err instanceof Error ? err.message : err);
}

const currentMapping = () => mapping.value.map((field) => field || null);

/** @param {(string | null)[] | undefined} withMapping */
async function runPreview(withMapping) {
  const gen = ++generation;
  busy.value = true;
  error.value = '';
  mappingError.value = '';
  previewFresh.value = false;
  try {
    const result = await participantsApi.previewImport(eventId.value, {
      csv: csv.value,
      mapping: withMapping,
    });
    if (gen !== generation) return;
    preview.value = result;
    mapping.value = result.mapping.map((field) => field ?? '');
    mappingError.value = result.mappingProblem ?? '';
    previewFresh.value = !result.mappingProblem;
  } catch (err) {
    if (gen === generation) showError(err);
  } finally {
    if (gen === generation) busy.value = false;
  }
}

/** @param {File} file */
async function chooseFile(file) {
  const gen = ++generation;
  preview.value = null;
  previewFresh.value = false;
  error.value = '';
  mappingError.value = '';
  if (!file) return;
  if (file.size > MAX_FILE_BYTES) {
    error.value = 'That file is over 1 MB. Split it into smaller files and import them one by one.';
    return;
  }
  const text = await file.text();
  if (gen !== generation) return;
  fileName.value = file.name;
  csv.value = text;
  msrNotComing.value = 0;
  await runPreview(undefined);
}

const msrFetching = ref(false);

/**
 * Gets an MSR event's entries and previews them like a file. The generation is taken when the
 * fetch starts, so a file chosen while MSR answers wins over the slower answer.
 * @param {import('../../api/msr.js').MsrEvent} msrEvent
 */
async function useMsrEvent(msrEvent) {
  const gen = ++generation;
  preview.value = null;
  previewFresh.value = false;
  error.value = '';
  mappingError.value = '';
  msrFetching.value = true;
  try {
    const msr = await msrApi.fetchMsrEntries(eventId.value, msrEvent.id);
    if (gen !== generation) return;
    if (msr.entries === 0) {
      error.value = `MotorsportReg has no entries for ${msrEvent.name} yet.`;
      return;
    }
    fileName.value = `MotorsportReg: ${msrEvent.name}`;
    csv.value = msr.csv;
    msrNotComing.value = msr.notComing;
    await runPreview(undefined);
  } catch (err) {
    if (gen === generation) showError(err);
  } finally {
    msrFetching.value = false;
  }
}

/** @param {number} index @param {Event} event */
function onFieldChange(index, event) {
  const value = /** @type {HTMLSelectElement} */ (event.target).value;
  const next = [...mapping.value];
  // A field comes from one column only, so choosing it again moves it here.
  if (value !== '') {
    const other = next.indexOf(value);
    if (other !== -1) next[other] = '';
  }
  next[index] = value;
  mapping.value = next;
  runPreview(currentMapping());
}

async function apply() {
  if (!preview.value || !previewFresh.value) return;
  busy.value = true;
  error.value = '';
  try {
    const { counts } = await participantsApi.applyImport(eventId.value, {
      csv: csv.value,
      mapping: currentMapping(),
      createMembers: createMembers.value,
      updateMemberCars: updateMemberCars.value,
    });
    toasts.success(
      `Registered ${counts.registered} ${counts.registered === 1 ? 'driver' : 'drivers'}` +
        (counts.skipped > 0 ? `, skipped ${counts.skipped}` : ''),
    );
    await router.push(listPath.value);
  } catch (err) {
    showError(err);
  } finally {
    busy.value = false;
  }
}

/** @param {import('../../api/participants.js').RegImportPreview['items'][number]} item */
function outcome(item) {
  if (item.action === 'skip') return `Skip: ${item.reason}`;
  if (item.newMember) return createMembers.value ? 'Register, new member' : 'Register';
  return item.addCar && updateMemberCars.value ? 'Register member, add car' : 'Register member';
}
</script>

<template>
  <section class="stack">
    <p><RouterLink :to="listPath">← {{ eventName ? `${eventName} registration` : 'Registration' }}</RouterLink></p>
    <PageHeader
      title="Import registrations"
      description="From a registration export saved as CSV (comma, semicolon or tab separated). Drivers are matched to members by MotorsportReg ID, member number, then name."
    />

    <div class="sources">
      <FileDrop
        label="Registration file"
        title="From a registration export"
        hint="A CSV file, comma, semicolon or tab separated, up to 1 MB. You check the columns and drivers before anything is saved."
        accept=".csv,.tsv,.txt,text/csv,text/plain"
        @file="chooseFile"
      />
      <MsrEventPicker
        v-if="msrOn || msrPaused"
        :event-id="eventId"
        :fetching="msrFetching"
        :paused="msrPaused"
        @pick="useMsrEvent"
      />
    </div>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>

    <template v-if="preview">
      <h2>Columns in {{ fileName }}</h2>
      <p v-if="msrNotComing > 0" class="muted" role="status">
        {{ msrNotComing === 1 ? '1 cancelled or waitlisted registration was' : `${msrNotComing} cancelled or waitlisted registrations were` }}
        left out.
      </p>
      <p v-if="mappingError" class="alert" role="alert">{{ mappingError }}</p>
      <div class="table-scroll">
        <table class="grid" data-testid="import-mapping">
          <thead>
            <tr>
              <th scope="col">Column</th>
              <th scope="col">First row</th>
              <th scope="col">Imports as</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(header, i) in preview.headers" :key="i">
              <th scope="row">{{ header }}</th>
              <td class="sample">{{ preview.sample[i] }}</td>
              <td>
                <select
                  :value="mapping[i]"
                  :aria-label="`Import ${header} as`"
                  :disabled="busy"
                  @change="onFieldChange(i, $event)"
                >
                  <option v-for="option in fieldOptions" :key="option.value" :value="option.value">
                    {{ option.label }}
                  </option>
                </select>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="checks">
        <label class="check">
          <input v-model="createMembers" type="checkbox" /> Add new drivers to the club’s members
        </label>
        <label class="check">
          <input v-model="updateMemberCars" type="checkbox" /> Add new cars to members’ records
        </label>
      </div>

      <h2>What will happen</h2>
      <p data-testid="import-counts" aria-live="polite">
        {{ preview.counts.register }} to register ({{ preview.counts.newMembers }} not yet members),
        {{ preview.counts.skip }} skipped
      </p>
      <div class="table-scroll">
        <table class="grid" data-testid="import-rows">
          <thead>
            <tr>
              <th scope="col">Line</th>
              <th scope="col">Name</th>
              <th scope="col">Car</th>
              <th scope="col">Class</th>
              <th scope="col">Result</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in preview.items" :key="item.line" :class="item.action">
              <td>{{ item.line }}</td>
              <td>{{ item.name }}</td>
              <td>{{ item.carNumber }}</td>
              <td>{{ item.className }}</td>
              <td>
                {{ outcome(item) }}
                <ul v-if="item.warnings.length > 0" class="warnings">
                  <li v-for="warning in item.warnings" :key="warning">{{ warning }}</li>
                </ul>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="form-actions">
        <RouterLink class="btn" :to="listPath">Cancel</RouterLink>
        <button
          class="btn btn-primary"
          type="button"
          :disabled="busy || !previewFresh || toRegister === 0"
          @click="apply"
        >
          <Upload :size="18" aria-hidden="true" />
          {{ toRegister === 1 ? 'Register 1 driver' : `Register ${toRegister} drivers` }}
        </button>
      </div>
    </template>
  </section>
</template>

<style scoped>
/* UI redesign step 16: the file and MotorsportReg side by side from a laptop. */
.sources {
  display: grid;
  gap: var(--space-4);
  grid-template-columns: minmax(0, 1fr);
}
@media (min-width: 60rem) {
  .sources:has(> :nth-child(2)) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
/* Positioned, so hidden labels inside can't widen the page on phones. */
.table-scroll {
  position: relative;
  overflow-x: auto;
}
.grid {
  border-collapse: collapse;
}
.grid th,
.grid td {
  padding: var(--space-1) var(--space-3);
  border-bottom: var(--border-width) solid var(--color-border);
  text-align: left;
  vertical-align: top;
}
.sample {
  color: var(--color-text-muted);
}
.skip td {
  color: var(--color-text-muted);
}
.warnings {
  margin: var(--space-1) 0 0;
  padding-left: var(--space-4);
  font-size: var(--font-size-1);
}
.checks {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-4);
}
</style>
