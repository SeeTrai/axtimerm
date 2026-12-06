<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- Edit a season's whole class list and save it in one request, so groupings stay consistent. -->
<script setup>
import { ArrowDown, ArrowUp, ClipboardPaste, Plus, Trash2 } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import { ApiError } from '../../../api/client.js';
import { replaceClasses } from '../../../api/seasons.js';
import AppDialog from '../../../components/AppDialog.vue';
import EmptyState from '../../../components/EmptyState.vue';
import { blankClassRow, fromClassRows, parsePastedClasses, toClassRow } from '../../../seasonForm.js';
import { useToastsStore } from '../../../stores/toasts.js';

const props = defineProps({
  seasonId: { type: Number, required: true },
  /** @type {import('vue').PropType<import('../../../api/seasons.js').SeasonClass[]>} */
  classes: { type: Array, required: true },
});
const emit = defineEmits(['saved']);
const toasts = useToastsStore();

/** @type {import('vue').Ref<import('../../../seasonForm.js').ClassRow[]>} */
const rows = ref([]);
const saved = ref('');
function reset() {
  rows.value = props.classes.map(toClassRow);
  saved.value = JSON.stringify(rows.value);
}
watch(() => props.classes, reset, { immediate: true });
const dirty = computed(() => JSON.stringify(rows.value) !== saved.value);

const busy = ref(false);
const error = ref('');
/** @type {import('vue').Ref<Record<string, string>>} */
const fields = ref({});
/** @param {number} i @param {string} field */
const problem = (i, field) => fields.value[`classes.${i}.${field}`] ?? '';
const problems = computed(() =>
  Object.entries(fields.value).map(([key, message]) => {
    const [, index, field] = key.split('.');
    const row = rows.value[Number(index)];
    const labels = { name: 'name', paxIndexE4: 'index', paxClass: 'PAX class' };
    return `Row ${Number(index) + 1}${row?.name ? ` (${row.name})` : ''}: ${/** @type {any} */ (labels)[field] ?? field} ${message}`;
  }),
);

function add() {
  rows.value.push(blankClassRow());
}
/** @param {number} i */
function remove(i) {
  rows.value.splice(i, 1);
}
/** @param {number} i @param {number} step */
function move(i, step) {
  const j = i + step;
  if (j < 0 || j >= rows.value.length) return;
  const list = rows.value;
  [list[i], list[j]] = [list[j], list[i]];
}

// Pasting from a spreadsheet is the quick way to enter dozens of classes.
const pasting = ref(false);
const pasteText = ref('');
const pasted = computed(() => parsePastedClasses(pasteText.value));
/** @param {'replace' | 'append'} mode */
function applyPaste(mode) {
  rows.value = mode === 'replace' ? pasted.value : [...rows.value, ...pasted.value];
  pasting.value = false;
  pasteText.value = '';
}

async function save() {
  error.value = '';
  const { classes, fields: local } = fromClassRows(rows.value);
  fields.value = local;
  if (Object.keys(local).length > 0) {
    error.value = 'Please check the highlighted classes';
    return;
  }
  busy.value = true;
  try {
    const { items } = await replaceClasses(props.seasonId, classes);
    emit('saved', items);
    toasts.success(`Saved ${items.length} classes`);
  } catch (err) {
    if (err instanceof ApiError && err.fields) fields.value = err.fields;
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <!-- Disabled while saving, so edits made during the request can't be lost when it returns. -->
  <fieldset class="stack editor" :disabled="busy" :aria-busy="busy">
    <legend class="visually-hidden">Classes</legend>
    <div class="toolbar">
      <button class="btn" type="button" @click="add"><Plus :size="18" aria-hidden="true" /> Add class</button>
      <button class="btn" type="button" @click="pasting = true">
        <ClipboardPaste :size="18" aria-hidden="true" /> Paste from spreadsheet
      </button>
      <span v-if="dirty" class="muted">Unsaved changes</span>
      <button class="btn btn-primary push" type="button" :disabled="busy || !dirty" @click="save">
        Save classes
      </button>
    </div>

    <div v-if="error" class="alert" role="alert">
      <p>{{ error }}</p>
      <ul v-if="problems.length > 0">
        <li v-for="text in problems" :key="text">{{ text }}</li>
      </ul>
    </div>

    <EmptyState
      v-if="rows.length === 0"
      title="No classes"
      text="Add classes one by one, or paste them from a spreadsheet."
    />
    <div v-else class="table-scroll">
      <table class="classes" data-testid="classes">
        <thead>
          <tr>
            <th scope="col">Class</th>
            <th scope="col">PAX index</th>
            <th scope="col">PAX class</th>
            <th scope="col">Category</th>
            <th scope="col">Description</th>
            <th scope="col">Ladies</th>
            <th scope="col">Stock</th>
            <th scope="col">Fun</th>
            <th scope="col">Points</th>
            <th scope="col"><span class="visually-hidden">Order and remove</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, i) in rows" :key="i" :data-class="row.name">
            <td>
              <input
                v-model="row.name"
                class="short"
                :aria-label="`Row ${i + 1} class`"
                :aria-invalid="problem(i, 'name') ? 'true' : undefined"
              />
            </td>
            <td>
              <input
                v-model="row.paxIndexText"
                class="short mono"
                inputmode="decimal"
                :aria-label="`${row.name || `Row ${i + 1}`} PAX index`"
                :aria-invalid="problem(i, 'paxIndexE4') ? 'true' : undefined"
              />
            </td>
            <td>
              <input
                v-model="row.paxClass"
                class="short"
                :aria-label="`${row.name || `Row ${i + 1}`} PAX class`"
                :aria-invalid="problem(i, 'paxClass') ? 'true' : undefined"
              />
            </td>
            <td><input v-model="row.category" :aria-label="`${row.name || `Row ${i + 1}`} category`" /></td>
            <td><input v-model="row.description" :aria-label="`${row.name || `Row ${i + 1}`} description`" /></td>
            <td><input v-model="row.isLadies" type="checkbox" :aria-label="`${row.name || `Row ${i + 1}`} ladies`" /></td>
            <td><input v-model="row.isStock" type="checkbox" :aria-label="`${row.name || `Row ${i + 1}`} stock`" /></td>
            <td><input v-model="row.isFun" type="checkbox" :aria-label="`${row.name || `Row ${i + 1}`} fun`" /></td>
            <td>
              <input
                v-model="row.includeInPoints"
                type="checkbox"
                :aria-label="`${row.name || `Row ${i + 1}`} counts for points`"
              />
            </td>
            <td class="row-actions">
              <button class="icon-btn" type="button" :aria-label="`Move ${row.name || `row ${i + 1}`} up`" :disabled="i === 0" @click="move(i, -1)">
                <ArrowUp :size="16" aria-hidden="true" />
              </button>
              <button class="icon-btn" type="button" :aria-label="`Move ${row.name || `row ${i + 1}`} down`" :disabled="i === rows.length - 1" @click="move(i, 1)">
                <ArrowDown :size="16" aria-hidden="true" />
              </button>
              <button class="icon-btn" type="button" :aria-label="`Remove ${row.name || `row ${i + 1}`}`" @click="remove(i)">
                <Trash2 :size="16" aria-hidden="true" />
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <AppDialog v-model:open="pasting" title="Paste classes">
      <div class="form">
        <p class="muted">
          Copy the rows from a spreadsheet. Columns: class, PAX index, PAX class, category,
          description. A header row is skipped.
        </p>
        <label class="paste">
          <span class="visually-hidden">Pasted rows</span>
          <textarea v-model="pasteText" rows="8" class="mono" placeholder="SS&#9;0.840" />
        </label>
        <p class="muted" aria-live="polite">{{ pasted.length }} classes found</p>
        <div class="form-actions">
          <button class="btn" type="button" @click="pasting = false">Cancel</button>
          <button class="btn" type="button" :disabled="pasted.length === 0" @click="applyPaste('append')">
            Add to list
          </button>
          <button class="btn btn-primary" type="button" :disabled="pasted.length === 0" @click="applyPaste('replace')">
            Replace list
          </button>
        </div>
      </div>
    </AppDialog>
  </fieldset>
</template>

<style scoped>
.editor {
  border: 0;
  padding: 0;
  margin: 0;
  min-width: 0;
}
.toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}
.push {
  margin-left: auto;
}
.table-scroll {
  position: relative;
  overflow-x: auto;
}
.classes {
  border-collapse: collapse;
  font-size: var(--font-size-1);
}
.classes th,
.classes td {
  padding: var(--space-1) var(--space-2);
  border-bottom: var(--border-width) solid var(--color-border);
  text-align: left;
  white-space: nowrap;
}
.classes input:not([type='checkbox']) {
  min-height: var(--tap-target);
  padding: var(--space-1) var(--space-2);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  background: var(--color-surface);
  color: var(--color-text);
}
.classes input[aria-invalid='true'] {
  border-color: var(--color-danger);
}
.short {
  width: 6rem;
}
.row-actions {
  display: flex;
  gap: var(--space-1);
}
.paste textarea {
  width: 100%;
  padding: var(--space-2);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  background: var(--color-surface);
  color: var(--color-text);
}
</style>
