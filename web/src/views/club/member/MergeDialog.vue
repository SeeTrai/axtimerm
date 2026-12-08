<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- Find duplicates of a member and merge them in, after a side-by-side preview of the result. -->
<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { planMerge } from '../../../../../server/src/domain/members/merge.js';
import * as membersApi from '../../../api/members.js';
import AppDialog from '../../../components/AppDialog.vue';
import { addressText, carText, localDate, membershipText } from '../../../memberForm.js';
import { useToastsStore } from '../../../stores/toasts.js';

const props = defineProps({
  clubId: { type: Number, required: true },
  /** @type {import('vue').PropType<import('../../../api/members.js').Member>} */
  keep: { type: Object, required: true },
});
const emit = defineEmits(['merged']);
const open = defineModel('open', { type: Boolean, default: false });
const toasts = useToastsStore();
const today = localDate(new Date());

const query = ref('');
/** @type {import('vue').Ref<import('../../../api/members.js').Member[]>} */
const found = ref([]);
/** @type {import('vue').Ref<import('../../../api/members.js').Member[]>} */
const chosen = ref([]);
const busy = ref(false);
const error = ref('');

/** @type {ReturnType<typeof setTimeout> | undefined} */
let typing;
/** @type {AbortController | null} */
let inFlight = null;

/** @param {string} text */
async function search(text) {
  inFlight?.abort();
  const controller = new AbortController();
  inFlight = controller;
  try {
    const res = await membersApi.searchMembers(
      props.clubId,
      { q: text, limit: 20 },
      { signal: controller.signal },
    );
    found.value = res.items.filter((m) => m.id !== props.keep.id);
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') return;
    error.value = err instanceof Error ? err.message : String(err);
  }
}

watch(query, (text) => {
  clearTimeout(typing);
  typing = setTimeout(() => search(text), 200);
});

// Start with people of the same last name, the usual kind of duplicate.
watch(open, (isOpen) => {
  if (!isOpen) return;
  chosen.value = [];
  found.value = [];
  error.value = '';
  query.value = props.keep.lastName;
  clearTimeout(typing);
  search(query.value);
});
onBeforeUnmount(() => {
  clearTimeout(typing);
  inFlight?.abort();
});

/** @param {import('../../../api/members.js').Member} member */
const isChosen = (member) => chosen.value.some((m) => m.id === member.id);
/** @param {import('../../../api/members.js').Member} member */
function toggle(member) {
  chosen.value = isChosen(member)
    ? chosen.value.filter((m) => m.id !== member.id)
    : [...chosen.value, member];
}

const result = computed(() =>
  chosen.value.length > 0 ? { ...planMerge(props.keep, chosen.value), id: props.keep.id } : null,
);
const columns = computed(() =>
  result.value
    ? [
        { key: 'keep', title: 'Keeping', member: props.keep },
        ...chosen.value.map((m, i) => ({ key: `dup-${m.id}`, title: `Merging ${i + 1}`, member: m })),
        { key: 'result', title: 'After merge', member: result.value },
      ]
    : [],
);

/** @typedef {import('../../../../../server/src/domain/members/merge.js').MergeableMember} M */
/** @type {{ label: string, value: (m: M) => string }[]} */
const ROWS = [
  { label: 'Name', value: (m) => `${m.firstName} ${m.lastName}` },
  { label: 'Number', value: (m) => m.dedicatedNumber },
  { label: 'Class', value: (m) => m.dedicatedClass },
  { label: 'Member #', value: (m) => m.clubMemberNo },
  { label: 'Member', value: (m) => membershipText(m, today) },
  { label: 'Email', value: (m) => m.email },
  { label: 'Phones', value: (m) => m.contact.phones.map((p) => p.number).join('\n') },
  { label: 'Addresses', value: (m) => m.contact.addresses.map(addressText).join('\n') },
  { label: 'Cars', value: (m) => m.cars.map(carText).join('\n') },
  { label: 'Events', value: (m) => String(m.totalEvents) },
  { label: 'Runs', value: (m) => String(m.totalRuns) },
];

async function merge() {
  busy.value = true;
  error.value = '';
  try {
    const { member } = await membersApi.mergeMembers(
      props.clubId,
      props.keep.id,
      chosen.value.map((m) => m.id),
    );
    toasts.success(
      chosen.value.length === 1 ? 'Merged 1 member' : `Merged ${chosen.value.length} members`,
    );
    emit('merged', member);
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AppDialog v-model:open="open" :title="`Merge into ${keep.firstName} ${keep.lastName}`">
    <div class="form">
      <p class="muted">
        Choose the duplicate records. Their cars and contact details move to this member, empty
        fields are filled in from them, and then the duplicates are deleted.
      </p>
      <p v-if="error" class="alert" role="alert">{{ error }}</p>
      <label class="field">
        <span>Find duplicates</span>
        <input v-model="query" type="search" autocomplete="off" />
      </label>
      <ul class="found" aria-label="Matching members">
        <li v-if="found.length === 0" class="muted">No other members match.</li>
        <li v-for="m in found" :key="m.id">
          <label>
            <input type="checkbox" :checked="isChosen(m)" @change="toggle(m)" />
            {{ m.firstName }} {{ m.lastName }}
            <span class="muted">{{ [m.dedicatedNumber, m.dedicatedClass, m.email].filter(Boolean).join(' · ') }}</span>
          </label>
        </li>
      </ul>

      <div v-if="result" class="table-scroll">
        <table class="preview" data-testid="merge-preview">
          <thead>
            <tr>
              <td />
              <th v-for="col in columns" :key="col.key" scope="col">{{ col.title }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in ROWS" :key="row.label">
              <th scope="row">{{ row.label }}</th>
              <td v-for="col in columns" :key="col.key" :class="{ result: col.key === 'result' }">
                {{ row.value(col.member) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="form-actions">
        <button class="btn" type="button" @click="open = false">Cancel</button>
        <button class="btn btn-danger" type="button" :disabled="busy || chosen.length === 0" @click="merge">
          {{ chosen.length > 1 ? `Merge ${chosen.length} members` : 'Merge member' }}
        </button>
      </div>
    </div>
  </AppDialog>
</template>

<style scoped>
.field {
  display: grid;
  gap: var(--space-1);
  font-weight: 600;
}
.field input {
  min-height: var(--tap-target);
  padding: var(--space-2) var(--space-3);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-weight: normal;
}
.found {
  display: grid;
  gap: var(--space-1);
  max-height: 12rem;
  overflow-y: auto;
  padding: 0;
  margin: 0;
  list-style: none;
}
.found label {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  min-height: var(--tap-target);
}
.table-scroll {
  overflow-x: auto;
}
.preview {
  border-collapse: collapse;
  font-size: var(--font-size-1);
}
.preview th,
.preview td {
  padding: var(--space-1) var(--space-2);
  border-bottom: var(--border-width) solid var(--color-border);
  text-align: left;
  vertical-align: top;
  white-space: pre-line;
}
.preview .result {
  font-weight: 600;
}
</style>
