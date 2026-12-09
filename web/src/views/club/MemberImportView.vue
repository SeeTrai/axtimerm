<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Import members from a spreadsheet: choose a file, check the columns, see what each row will
     do, then import. Nothing is saved until "Import". -->
<script setup>
import { Upload } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError } from '../../api/client.js';
import * as membersApi from '../../api/members.js';
import * as msrApi from '../../api/msr.js';
import EmptyState from '../../components/EmptyState.vue';
import FileDrop from '../../components/FileDrop.vue';
import PageHeader from '../../components/PageHeader.vue';
import { useClubsStore } from '../../stores/clubs.js';
import { useToastsStore } from '../../stores/toasts.js';

/** The API takes JSON bodies up to 1 MB. */
const MAX_FILE_BYTES = 1_000_000;

const route = useRoute();
const router = useRouter();
const clubs = useClubsStore();
const toasts = useToastsStore();
const club = computed(() => clubs.byShort(String(route.params.clubShort)));
const listPath = computed(() => `/c/${route.params.clubShort}/admin/members`);

const fileName = ref('');
const csv = ref('');
/** @type {import('vue').Ref<import('../../api/members.js').ImportPreview | null>} */
const preview = ref(null);
/** @type {import('vue').Ref<string[]>} */
const mapping = ref([]);
const busy = ref(false);
const error = ref('');
const mappingError = ref('');

const fieldOptions = computed(() => [
  { value: '', label: '— Don’t import —' },
  ...(preview.value?.fields ?? []).map((f) => ({ value: f.id, label: f.label })),
]);
const fieldLabel = computed(
  () => new Map((preview.value?.fields ?? []).map((f) => [f.id, f.label.toLowerCase()])),
);
const toImport = computed(() =>
  preview.value ? preview.value.counts.create + preview.value.counts.update : 0,
);

/** @param {unknown} err */
function showError(err) {
  if (err instanceof ApiError && err.fields?.mapping) mappingError.value = err.fields.mapping;
  else error.value = err instanceof ApiError && err.fields?.csv ? err.fields.csv : String(err instanceof Error ? err.message : err);
}

// Every new file or column choice starts a new preview. Only the newest one may show its result,
// and Import is only offered for a preview that matches the file and columns on screen.
let generation = 0;
const previewFresh = ref(false);
// MotorsportReg (P11.3): offered only when the club turned it on.
const msrOn = ref(false);
// While MotorsportReg is paused (until it is checked against MSR's current API) the card shows
// greyed out with a note instead.
const msrPaused = ref(false);

watch(
  () => club.value?.id,
  async (id) => {
    msrOn.value = false;
    msrPaused.value = false;
    if (id === undefined) return;
    try {
      const { on, enabled } = await msrApi.getClubMsrAvailable(id);
      if (club.value?.id !== id) return;
      msrPaused.value = enabled === false;
      msrOn.value = on && !msrPaused.value;
    } catch {
      // No MotorsportReg card then; the file import works the same.
    }
  },
  { immediate: true },
);

async function fromMsr() {
  const target = club.value;
  if (!target) return;
  const gen = ++generation;
  preview.value = null;
  previewFresh.value = false;
  error.value = '';
  mappingError.value = '';
  busy.value = true;
  try {
    const res = await msrApi.fetchMsrMembers(target.id);
    if (gen !== generation) return;
    if (res.members === 0) {
      error.value = 'MotorsportReg lists no members for the club.';
      busy.value = false;
      return;
    }
    fileName.value = 'MotorsportReg members';
    csv.value = res.csv;
    await runPreview(undefined, gen);
  } catch (err) {
    if (gen === generation) {
      showError(err);
      busy.value = false;
    }
  }
}

/** @param {(string | null)[] | undefined} withMapping @param {number} gen */
async function runPreview(withMapping, gen) {
  const target = club.value;
  if (!target) return;
  busy.value = true;
  error.value = '';
  mappingError.value = '';
  previewFresh.value = false;
  try {
    const result = await membersApi.previewImport(target.id, { csv: csv.value, mapping: withMapping });
    if (gen !== generation) return;
    preview.value = result;
    mapping.value = result.mapping.map((field) => field ?? '');
    // Headers the server didn't recognise: show the columns so the names can be chosen.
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
  busy.value = true;
  await clubs.load();
  const text = await file.text();
  if (gen !== generation) return;
  fileName.value = file.name;
  csv.value = text;
  await runPreview(undefined, gen);
}

/** @param {number} index @param {string} value */
function setField(index, value) {
  const next = [...mapping.value];
  // A field comes from one column only, so choosing it again moves it here.
  if (value !== '') {
    const other = next.indexOf(value);
    if (other !== -1) next[other] = '';
  }
  next[index] = value;
  mapping.value = next;
  runPreview(
    next.map((field) => field || null),
    ++generation,
  );
}

/** @param {number} index @param {Event} event */
function onFieldChange(index, event) {
  setField(index, /** @type {HTMLSelectElement} */ (event.target).value);
}

async function apply() {
  const target = club.value;
  if (!target || !preview.value || !previewFresh.value) return;
  busy.value = true;
  error.value = '';
  try {
    const { counts } = await membersApi.applyImport(target.id, {
      csv: csv.value,
      mapping: mapping.value.map((field) => field || null),
    });
    toasts.success(`Imported ${counts.create} new and updated ${counts.update} members`);
    await router.push(listPath.value);
  } catch (err) {
    showError(err);
  } finally {
    busy.value = false;
  }
}

/** @param {import('../../api/members.js').ImportPreview['items'][number]} item */
function outcome(item) {
  if (item.action === 'create') return 'New member';
  if (item.action === 'update') {
    return `Update ${item.changes.map((c) => (c === 'phone' || c === 'address' || c === 'car' ? `add ${c}` : (fieldLabel.value.get(c) ?? c))).join(', ')}`;
  }
  return `Skip: ${item.reason}`;
}
</script>

<template>
  <section class="stack">
    <p><RouterLink :to="listPath">← All members</RouterLink></p>
    <PageHeader
      title="Import members"
      description="From a spreadsheet saved as CSV (comma, semicolon or tab separated). Existing members are matched by MotorsportReg ID (when the file has one), member number, then name."
    />

    <EmptyState v-if="clubs.items.length > 0 && !club" title="No club here" text="There is no club with this address." />
    <template v-else>
      <div class="sources">
        <FileDrop
          label="Spreadsheet file"
          title="From a spreadsheet"
          hint="A CSV file, comma, semicolon or tab separated, up to 1 MB. You check the columns before anything is saved."
          accept=".csv,.tsv,.txt,text/csv,text/plain"
          :disabled="busy"
          @file="chooseFile"
        />
        <div
          v-if="msrOn || msrPaused"
          class="card msr-members"
          :class="{ 'msr-paused': msrPaused }"
          data-testid="msr-members"
        >
          <h2>From MotorsportReg</h2>
          <p v-if="msrPaused" class="msr-note" role="note" data-testid="msr-paused">
            Not available yet. The MotorsportReg integration is pending verification against
            MotorsportReg's current API, so it is turned off for now. Use a CSV file exported from
            MotorsportReg instead.
          </p>
          <p class="muted">Bring in the club's members straight from MotorsportReg (needs the internet). Members are matched by MotorsportReg ID first.</p>
          <div class="form-actions">
            <button class="btn" type="button" :disabled="busy || msrPaused" @click="fromMsr">Get MotorsportReg members</button>
          </div>
        </div>
      </div>
      <p v-if="error" class="alert" role="alert">{{ error }}</p>

      <template v-if="preview">
        <h2>Columns in {{ fileName }}</h2>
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

        <h2>What will happen</h2>
        <p data-testid="import-counts" aria-live="polite">
          {{ preview.counts.create }} new, {{ preview.counts.update }} updated,
          {{ preview.counts.skip }} skipped
        </p>
        <div class="table-scroll">
          <table class="grid" data-testid="import-rows">
            <thead>
              <tr>
                <th scope="col">Line</th>
                <th scope="col">Name</th>
                <th scope="col">Result</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in preview.items" :key="item.line" :class="item.action">
                <td>{{ item.line }}</td>
                <td>{{ item.name }}</td>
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
          <button class="btn btn-primary" type="button" :disabled="busy || !previewFresh || toImport === 0 || Boolean(mappingError)" @click="apply">
            <Upload :size="18" aria-hidden="true" />
            {{ toImport === 1 ? 'Import 1 member' : `Import ${toImport} members` }}
          </button>
        </div>
      </template>
    </template>
  </section>
</template>

<style scoped>
.msr-members {
  display: grid;
  gap: var(--space-2);
}
.msr-paused > :not(h2, .msr-note) {
  opacity: 0.55;
}
.msr-note {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-2);
  background: var(--color-surface-2);
}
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
.msr-members {
  align-content: start;
}
.table-scroll {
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
</style>
