<!-- SPDX-License-Identifier: GPL-3.0-only -->
<script setup>
import { Merge, Trash2 } from '@lucide/vue';
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError } from '../../api/client.js';
import * as membersApi from '../../api/members.js';
import EmptyState from '../../components/EmptyState.vue';
import PageHeader from '../../components/PageHeader.vue';
import { fromMemberForm, toMemberForm } from '../../memberForm.js';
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
const form = reactive(toMemberForm());
const saved = ref(JSON.stringify(toMemberForm()));
const dirty = computed(() => JSON.stringify(form) !== saved.value);

/** @param {import('../../api/members.js').Member} value */
function show(value) {
  member.value = value;
  Object.assign(form, toMemberForm(value));
  saved.value = JSON.stringify(form);
}

async function load() {
  loading.value = true;
  error.value = '';
  member.value = null;
  try {
    await clubs.load();
    const { member: found } = await membersApi.getMember(Number(route.params.id));
    // A member of another club only shows under its own club's address.
    if (found.clubId === club.value?.id) show(found);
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

async function save() {
  const current = member.value;
  if (!current) return;
  const { body, errors } = fromMemberForm(form);
  fields.value = errors;
  if (Object.keys(errors).length > 0) {
    formError.value = 'Please check the highlighted fields';
    return;
  }
  busy.value = true;
  formError.value = '';
  try {
    const res = await membersApi.updateMember(current.id, body);
    show(res.member);
    toasts.success('Saved');
  } catch (err) {
    if (err instanceof ApiError && err.fields) fields.value = err.fields;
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
  show(merged);
  merging.value = false;
}
</script>

<template>
  <section class="stack">
    <p><RouterLink :to="listPath">← All members</RouterLink></p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-else-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!member" title="No member here" text="This member doesn’t exist, or was merged into another.">
      <RouterLink class="btn" :to="listPath">All members</RouterLink>
    </EmptyState>

    <template v-else-if="club">
      <PageHeader :title="`${member.firstName} ${member.lastName}`">
        <template #description>
          {{ member.totalEvents }} events, {{ member.totalRuns }} runs
        </template>
        <template #actions>
          <button v-if="canMerge" class="btn" type="button" @click="merging = true">
            <Merge :size="18" aria-hidden="true" /> Merge with…
          </button>
          <button class="btn btn-danger" type="button" @click="remove">
            <Trash2 :size="18" aria-hidden="true" /> Delete
          </button>
        </template>
      </PageHeader>

      <form class="form wide" novalidate @submit.prevent="save">
        <p v-if="formError" class="alert" role="alert">{{ formError }}</p>
        <MemberForm :form="form" :fields="fields" :club-id="club.id" :member-id="member.id" />
        <div class="form-actions">
          <span v-if="dirty" class="muted">Unsaved changes</span>
          <button class="btn btn-primary" type="submit" :disabled="busy || !dirty">Save member</button>
        </div>
      </form>

      <section class="stack">
        <h2>Event history</h2>
        <EmptyState title="No events yet" text="Events this driver entered will be listed here." />
      </section>

      <MergeDialog v-model:open="merging" :club-id="club.id" :keep="member" @merged="onMerged" />
    </template>
  </section>
</template>

<style scoped>
.form.wide {
  max-width: 48rem;
}
</style>
