<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<script setup>
import { Download, Upload, UserPlus } from '@lucide/vue';
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError } from '../../api/client.js';
import * as membersApi from '../../api/members.js';
import AppDialog from '../../components/AppDialog.vue';
import EmptyState from '../../components/EmptyState.vue';
import PageHeader from '../../components/PageHeader.vue';
import SearchField from '../../components/SearchField.vue';
import { fromMemberForm, localDate, membershipText, toMemberForm } from '../../memberForm.js';
import { useClubsStore } from '../../stores/clubs.js';
import { useToastsStore } from '../../stores/toasts.js';
import MemberForm from './member/MemberForm.vue';

const PAGE_SIZE = 50;

const route = useRoute();
const router = useRouter();
const clubs = useClubsStore();
const toasts = useToastsStore();

const club = computed(() => clubs.byShort(String(route.params.clubShort)));
const today = localDate(new Date());

// The search text and page live in the URL, so Back returns to the same list.
const query = ref(String(route.query.q ?? ''));
const page = computed(() => Math.max(1, Number(route.query.page) || 1));
const loading = ref(true);
const error = ref('');
/** @type {import('vue').Ref<import('../../api/members.js').Member[]>} */
const members = ref([]);
const total = ref(0);
const pages = computed(() => Math.max(1, Math.ceil(total.value / PAGE_SIZE)));

/** @type {AbortController | null} */
let inFlight = null;
async function load() {
  inFlight?.abort();
  const controller = new AbortController();
  inFlight = controller;
  loading.value = true;
  error.value = '';
  try {
    await clubs.load();
    if (!club.value) return;
    const res = await membersApi.searchMembers(
      club.value.id,
      { q: String(route.query.q ?? ''), limit: PAGE_SIZE, offset: (page.value - 1) * PAGE_SIZE },
      { signal: controller.signal },
    );
    members.value = res.items;
    total.value = res.total;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') return;
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (inFlight === controller) loading.value = false;
  }
}
onMounted(load);
watch(() => [route.params.clubShort, route.query.q, route.query.page], load);
onBeforeUnmount(() => inFlight?.abort());

// Instant search: update the URL a moment after typing stops.
/** @type {ReturnType<typeof setTimeout> | undefined} */
let typing;
// Back and Forward change the URL's search; show it in the box without searching again.
let fromUrl = false;
watch(
  () => String(route.query.q ?? ''),
  (q) => {
    if (q === query.value.trim()) return;
    fromUrl = true;
    clearTimeout(typing);
    query.value = q;
  },
);
watch(query, (text) => {
  if (fromUrl) {
    fromUrl = false;
    return;
  }
  clearTimeout(typing);
  typing = setTimeout(() => {
    router.replace({ query: { ...route.query, q: text.trim() || undefined, page: undefined } });
  }, 200);
});
onBeforeUnmount(() => clearTimeout(typing));

/** @param {number} to */
function goTo(to) {
  router.push({ query: { ...route.query, page: to > 1 ? String(to) : undefined } });
}

// New member
const adding = ref(false);
const busy = ref(false);
const formError = ref('');
/** @type {import('vue').Ref<Record<string, string>>} */
const fields = ref({});
const draft = reactive(toMemberForm());

function startAdd() {
  Object.assign(draft, toMemberForm());
  formError.value = '';
  fields.value = {};
  adding.value = true;
}

async function saveNew() {
  const target = club.value;
  if (!target) return;
  const { body, errors, formFields } = fromMemberForm(draft);
  fields.value = errors;
  if (Object.keys(errors).length > 0) {
    formError.value = 'Please check the highlighted fields';
    return;
  }
  busy.value = true;
  formError.value = '';
  try {
    const { member } = await membersApi.createMember(target.id, body);
    adding.value = false;
    toasts.success(`Added ${member.firstName} ${member.lastName}`);
    await router.push(`/c/${target.shortName}/admin/members/${member.id}`);
  } catch (err) {
    if (err instanceof ApiError && err.fields) fields.value = formFields(err.fields);
    formError.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="stack">
    <PageHeader title="Members" description="Drivers, their cars and their club membership.">
      <template v-if="club" #actions>
        <RouterLink class="btn" :to="`/c/${club.shortName}/admin/members/import`">
          <Upload :size="18" aria-hidden="true" /> Import
        </RouterLink>
        <a class="btn" :href="membersApi.membersExportUrl(club.id)" download>
          <Download :size="18" aria-hidden="true" /> Export CSV
        </a>
        <button class="btn btn-primary" type="button" @click="startAdd">
          <UserPlus :size="18" aria-hidden="true" /> New member
        </button>
      </template>
    </PageHeader>

    <EmptyState v-if="!loading && !club && !error" title="No club here" text="There is no club with this address." />
    <template v-else>
      <div class="mem-tools">
        <SearchField v-model="query" label="Search members" placeholder="Name, car number or member number" />
        <p class="muted" aria-live="polite">
          {{ loading ? 'Searching…' : total === 1 ? '1 member' : `${total} members` }}
        </p>
      </div>

      <p v-if="error" class="alert" role="alert">{{ error }}</p>

      <EmptyState
        v-if="!loading && members.length === 0 && !error"
        :title="route.query.q ? 'No members match' : 'No members yet'"
        :text="route.query.q ? 'Try part of a first or last name, or a car number.' : 'Add members here, or they’re added as drivers register.'"
      />
      <div v-else-if="members.length > 0" class="card table-card">
        <table class="members" data-testid="members">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Number</th>
              <th scope="col">Class</th>
              <th scope="col" class="col-no">Member #</th>
              <th scope="col" class="col-member">Member</th>
              <th scope="col" class="num col-count">Events</th>
              <th scope="col" class="num col-count">Runs</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="member in members" :key="member.id">
              <th scope="row">
                <RouterLink :to="`/c/${club?.shortName}/admin/members/${member.id}`">
                  {{ member.lastName }}, {{ member.firstName }}
                </RouterLink>
              </th>
              <td>{{ member.dedicatedNumber }}</td>
              <td>{{ member.dedicatedClass || member.lastClass }}</td>
              <td class="col-no">{{ member.clubMemberNo }}</td>
              <td class="col-member">{{ membershipText(member, today) }}</td>
              <td class="num col-count">{{ member.totalEvents }}</td>
              <td class="num col-count">{{ member.totalRuns }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <nav v-if="pages > 1" class="pager" aria-label="Pages">
        <button class="btn" type="button" :disabled="page <= 1" @click="goTo(page - 1)">Previous</button>
        <span>Page {{ page }} of {{ pages }}</span>
        <button class="btn" type="button" :disabled="page >= pages" @click="goTo(page + 1)">Next</button>
      </nav>
    </template>

    <AppDialog v-if="club" v-model:open="adding" title="New member">
      <form class="form" novalidate @submit.prevent="saveNew">
        <p v-if="formError" class="alert" role="alert">{{ formError }}</p>
        <MemberForm :form="draft" :fields="fields" :club-id="club.id" />
        <div class="form-actions">
          <button class="btn" type="button" @click="adding = false">Cancel</button>
          <button class="btn btn-primary" type="submit" :disabled="busy">Add member</button>
        </div>
      </form>
    </AppDialog>
  </section>
</template>

<style scoped>
/* Search and count stay in view while the list scrolls (UI redesign, step 11). */
.mem-tools {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  gap: var(--space-4);
  align-items: center;
  padding-block: var(--space-2);
  background: var(--color-bg);
}
.mem-tools .search-field {
  flex: 0 1 30rem;
  min-width: 0;
}
.mem-tools p {
  flex: none;
}
.table-card {
  padding: 0;
}
.members {
  width: 100%;
  border-collapse: collapse;
}
.members th,
.members td {
  padding: var(--space-2) var(--space-3);
  border-bottom: var(--border-width) solid var(--color-border);
  text-align: left;
  white-space: nowrap;
}
.members tbody tr:last-child > * {
  border-bottom: 0;
}
/* The header row stays under the search while the list scrolls: no ancestor scrolls sideways,
   which would make it stick to that box instead of the page. */
.members thead th {
  position: sticky;
  top: calc(var(--tap-target) + 2 * var(--space-2));
  z-index: 1;
  background: var(--color-surface);
  color: var(--color-text-muted);
  font-size: var(--font-size-1);
  font-weight: 600;
  box-shadow: inset 0 calc(-1 * var(--border-width)) 0 var(--color-border);
}
.members tbody tr:hover > * {
  background: var(--color-surface-2);
}
.members .num {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
/* Half a laptop or a tablet: the member number gives way and long names wrap, so the list
   never runs past the window. The number is on the member's page. */
@media (max-width: 59.99rem) {
  .col-no {
    display: none;
  }
  .members tbody th {
    white-space: normal;
  }
}
/* Phones: name, number, class and membership; events and runs give way too. */
@media (max-width: 39.99rem) {
  .col-count {
    display: none;
  }
  .members th,
  .members td {
    padding-inline: var(--space-2);
    white-space: normal;
  }
}
.pager {
  display: flex;
  gap: var(--space-3);
  align-items: center;
}
</style>
