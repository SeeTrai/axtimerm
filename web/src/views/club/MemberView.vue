<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<script setup>
import { Merge, Trash2 } from '@lucide/vue';
import { computed, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError } from '../../api/client.js';
import * as membersApi from '../../api/members.js';
import EmptyState from '../../components/EmptyState.vue';
import PageHeader from '../../components/PageHeader.vue';
import { formatEventDate } from '../../eventForm.js';
import { fromMemberForm, toMemberForm } from '../../memberForm.js';
import { historyRow } from '../../memberHistory.js';
import { useAuthStore } from '../../stores/auth.js';
import { useClubsStore } from '../../stores/clubs.js';
import { useConfirmStore } from '../../stores/confirm.js';
import { useToastsStore } from '../../stores/toasts.js';
import MemberForm from './member/MemberForm.vue';
import MergeDialog from './member/MergeDialog.vue';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const clubs = useClubsStore();
const confirm = useConfirmStore();
const toasts = useToastsStore();

const club = computed(() => clubs.byShort(String(route.params.clubShort)));
const canMerge = computed(() =>
  club.value ? auth.can('club.manage', { clubId: club.value.id }) : false,
);
const listPath = computed(() => `/c/${route.params.clubShort}/admin/members`);

const loading = ref(true);
const error = ref('');
/** @type {import('vue').Ref<import('../../api/members.js').Member | null>} */
const member = ref(null);
/** @type {import('vue').Ref<import('../../api/members.js').MemberEvent[]>} */
const history = ref([]);
const historyError = ref('');
const historyRows = computed(() => history.value.map((h) => ({ h, row: historyRow(h) })));
const form = reactive(toMemberForm());
const saved = ref(JSON.stringify(toMemberForm()));
const dirty = computed(() => JSON.stringify(form) !== saved.value);

/** @param {import('../../api/members.js').Member} value */
function show(value) {
  member.value = value;
  Object.assign(form, toMemberForm(value));
  saved.value = JSON.stringify(form);
}

// The page is reused when the address changes to another member, so a slow load (or save) for the
// previous member must not replace the one now shown, or Save and Delete would target it.
let loadCount = 0;
async function load() {
  const count = ++loadCount;
  const id = Number(route.params.id);
  loading.value = true;
  error.value = '';
  member.value = null;
  history.value = [];
  historyError.value = '';
  try {
    await clubs.load();
    const [{ member: found }, events] = await Promise.all([
      membersApi.getMember(id),
      // The history is extra: if it fails, the member can still be edited.
      membersApi.memberEvents(id).catch((/** @type {unknown} */ err) => err),
    ]);
    // A member of another club only shows under its own club's address.
    if (count === loadCount && found.clubId === club.value?.id) {
      show(found);
      history.value = events instanceof Error ? [] : events.items;
      historyError.value = events instanceof Error ? events.message : '';
    }
  } catch (err) {
    if (count === loadCount && !(err instanceof ApiError && err.status === 404)) {
      error.value = err instanceof Error ? err.message : String(err);
    }
  } finally {
    if (count === loadCount) loading.value = false;
  }
}
watch(() => [route.params.clubShort, route.params.id], load, { immediate: true });

/** Whether `id` is still the member on screen (the address may have changed while waiting). */
const isShown = (/** @type {number} */ id) =>
  member.value?.id === id && Number(route.params.id) === id;

const busy = ref(false);
const formError = ref('');
/** @type {import('vue').Ref<Record<string, string>>} */
const fields = ref({});

async function save() {
  const current = member.value;
  if (!current) return;
  const { body, errors, formFields } = fromMemberForm(form);
  fields.value = errors;
  if (Object.keys(errors).length > 0) {
    formError.value = 'Please check the highlighted fields';
    return;
  }
  busy.value = true;
  formError.value = '';
  try {
    const res = await membersApi.updateMember(current.id, body);
    toasts.success('Saved');
    if (isShown(current.id)) show(res.member);
  } catch (err) {
    if (!isShown(current.id)) return;
    if (err instanceof ApiError && err.fields) fields.value = formFields(err.fields);
    formError.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}

async function remove() {
  const current = member.value;
  if (!current) return;
  const ok = await confirm.ask({
    title: `Delete ${current.firstName} ${current.lastName}?`,
    message: 'Their cars and contact details are deleted too. This can’t be undone.',
    confirmLabel: 'Delete member',
    danger: true,
  });
  if (!ok) return;
  try {
    await membersApi.deleteMember(current.id);
    toasts.success(`Deleted ${current.firstName} ${current.lastName}`);
    await router.push(listPath.value);
  } catch (err) {
    toasts.error(err);
  }
}

const merging = ref(false);
/** @param {import('../../api/members.js').Member} merged */
function onMerged(merged) {
  merging.value = false;
  if (!isShown(merged.id)) return;
  show(merged);
  // The merged records' events are this member's now.
  loadHistory(merged.id);
}

/** Reads the history again, keeping it only while the same member is shown. @param {number} id */
async function loadHistory(id) {
  try {
    const { items } = await membersApi.memberEvents(id);
    if (isShown(id)) {
      history.value = items;
      historyError.value = '';
    }
  } catch (err) {
    if (isShown(id)) historyError.value = err instanceof Error ? err.message : String(err);
  }
}
</script>

<template>
  <section class="stack">
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-else-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!member" title="No member here" text="This member doesn’t exist, or was merged into another.">
      <RouterLink class="btn" :to="listPath">All members</RouterLink>
    </EmptyState>

    <template v-else-if="club">
      <PageHeader :title="`${member.firstName} ${member.lastName}`" :back="listPath" back-label="All members">
        <template #description>
          {{ member.totalEvents }} events, {{ member.totalRuns }} runs
        </template>
        <template #actions>
          <!-- Merging reloads the member, so unsaved edits would be lost: save them first. -->
          <button
            v-if="canMerge"
            class="btn"
            type="button"
            :disabled="dirty"
            :title="dirty ? 'Save or undo your changes before merging' : undefined"
            @click="merging = true"
          >
            <Merge :size="18" aria-hidden="true" /> Merge with…
          </button>
          <button class="btn btn-danger" type="button" @click="remove">
            <Trash2 :size="18" aria-hidden="true" /> Delete
          </button>
        </template>
      </PageHeader>

      <div class="member-grid">
        <form class="form card" novalidate @submit.prevent="save">
          <p v-if="formError" class="alert" role="alert">{{ formError }}</p>
          <MemberForm :form="form" :fields="fields" :club-id="club.id" :member-id="member.id" />
          <div class="form-actions save-bar">
            <span v-if="dirty" class="muted">Unsaved changes</span>
            <button class="btn btn-primary" type="submit" :disabled="busy || !dirty">Save member</button>
          </div>
        </form>

        <section class="card stack" aria-labelledby="history-title">
          <h2 id="history-title">Event history</h2>
          <p v-if="historyError" class="alert" role="alert">{{ historyError }}</p>
          <EmptyState
            v-else-if="history.length === 0"
            title="No events yet"
            text="Events this driver entered will be listed here."
          />
          <ul v-else class="history" data-testid="member-history">
            <li v-for="{ h, row } in historyRows" :key="h.participantId">
              <span class="when muted small">{{ formatEventDate(h.date) }}</span>
              <RouterLink :to="`/c/${club.shortName}/events/${h.eventId}/results`">{{ h.eventName }}</RouterLink>
              <span class="small">
                {{ h.className }} #{{ h.carNumber }} · best {{ row.best }}
                <template v-if="row.classPlace !== '—'"> · {{ row.classPlace }} in class</template>
                <template v-if="row.points !== '—'"> · {{ row.points }} pts</template>
              </span>
              <span class="muted small">{{ row.runs }}</span>
            </li>
          </ul>
        </section>
      </div>

      <MergeDialog v-model:open="merging" :club-id="club.id" :keep="member" @merged="onMerged" />
    </template>
  </section>
</template>

<style scoped>
/* The member's details in a card, with their history beside it on a laptop (UI redesign,
   step 11). */
.member-grid {
  display: grid;
  gap: var(--space-4);
  align-items: start;
}
.member-grid > .form {
  max-width: none;
}
@media (min-width: 75rem) {
  .member-grid {
    grid-template-columns: minmax(0, 50rem) minmax(16rem, 1fr);
  }
}
/* One event per row, newest first; the column is narrow beside the form on a laptop. */
.history {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}
.history li {
  display: grid;
  gap: var(--space-1);
  padding-bottom: var(--space-3);
  border-bottom: var(--border-width) solid var(--color-border-subtle);
}
.history li:last-child {
  padding-bottom: 0;
  border-bottom: 0;
}
/* Save stays in reach at the bottom of the window on a long form. */
.save-bar {
  position: sticky;
  bottom: 0;
  padding-block: var(--space-2);
  background: var(--color-surface);
  border-top: var(--border-width) solid var(--color-border-subtle);
}
</style>
