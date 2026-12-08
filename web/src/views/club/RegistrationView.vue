<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- The registration table (phase-03 P3.3): find a member or add a new driver, then fix numbers,
     classes, run groups and payment inline. Changes from other tablets arrive live. -->
<script setup>
import { Layers, Pencil, Printer, Search, Trash2, Upload, UserPlus } from '@lucide/vue';
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ApiError } from '../../api/client.js';
import * as eventsApi from '../../api/events.js';
import * as participantsApi from '../../api/participants.js';
import * as seasonsApi from '../../api/seasons.js';
import AppDialog from '../../components/AppDialog.vue';
import EmptyState from '../../components/EmptyState.vue';
import PageHeader from '../../components/PageHeader.vue';
import { labelTab } from '../../labelTab.js';
import { labelUrl } from '../../printables.js';
import { EVENTS } from '../../realtime/socket.js';
import { joinStream } from '../../realtime/stream.js';
import {
  entryCarText,
  filterEntries,
  fromEntryForm,
  REG_MESSAGES,
  removeEntry,
  toEntryForm,
  upsertEntry,
} from '../../registration.js';
import { useClubsStore } from '../../stores/clubs.js';
import { useConfirmStore } from '../../stores/confirm.js';
import { useToastsStore } from '../../stores/toasts.js';
import EntryForm from './event/EntryForm.vue';

/** @typedef {import('../../api/participants.js').Participant} Participant */

const route = useRoute();
const clubs = useClubsStore();
const confirm = useConfirmStore();
const toasts = useToastsStore();
const club = computed(() => clubs.byShort(String(route.params.clubShort)));

const loading = ref(true);
const error = ref('');
/** @type {import('vue').Ref<import('../../api/events.js').Event | null>} */
const event = ref(null);
/** @type {import('vue').Ref<{ value: string, label: string }[]>} */
const classOptions = ref([]);
/** @type {import('vue').Ref<Participant[]>} */
const items = ref([]);
// The `seq` of the newest stream message applied (null before the snapshot). Once the live stream
// has sent its snapshot, it is newer than any list loaded over HTTP, and a write's HTTP response
// carrying a `seq` at or below this is already applied or overtaken (a later edit, or a delete
// whose id a new entry may reuse), so it is skipped.
/** @type {number | null} */
let liveSeq = null;
/** @type {(() => void) | null} */
let leave = null;
// Bumped on every load and on unmount, so a slow earlier load can't fill in a different event.
let loadCount = 0;

/**
 * Apply a write's response unless the live stream already brought this change or a newer one.
 * @param {number} seq
 * @param {() => void} apply
 */
function applyResult(seq, apply) {
  if (liveSeq === null || seq > liveSeq) apply();
}

async function load() {
  const mine = ++loadCount;
  leave?.();
  leave = null;
  liveSeq = null;
  loading.value = true;
  error.value = '';
  event.value = null;
  items.value = [];
  try {
    await clubs.load();
    const { event: found } = await eventsApi.getEvent(Number(route.params.id));
    if (mine !== loadCount || found.clubId !== club.value?.id) return;
    event.value = found;
    leave = joinStream(found.id, 'reg', EVENTS.REG_INIT, REG_MESSAGES, {
      onInit(snapshot) {
        liveSeq = snapshot.seq;
        items.value = snapshot.items;
      },
      onMessage(name, message) {
        liveSeq = message.seq;
        // Worker check-in messages share the stream; this page doesn't show them.
        if (name === EVENTS.REG_REMOVE) items.value = removeEntry(items.value, message.id);
        else if (name === EVENTS.REG_UPSERT) {
          items.value = upsertEntry(items.value, message.participant);
        }
      },
      onError: (reason) => {
        liveSeq = null;
        error.value = `Live updates are off (${reason}). Reload the page to try again.`;
      },
    });
    const [classes, list] = await Promise.all([
      seasonsApi.listClasses(found.seasonId),
      participantsApi.listParticipants(found.id),
    ]);
    if (mine !== loadCount) return;
    classOptions.value = classes.items.map((/** @type {{ name: string }} */ c) => ({
      value: c.name,
      label: c.name,
    }));
    if (liveSeq === null) items.value = list.items;
  } catch (err) {
    if (mine !== loadCount) return;
    if (!(err instanceof ApiError && err.status === 404)) {
      error.value = err instanceof Error ? err.message : String(err);
    }
  } finally {
    if (mine === loadCount) loading.value = false;
  }
}
watch(() => [route.params.clubShort, route.params.id], load, { immediate: true });
onBeforeUnmount(() => {
  loadCount++;
  leave?.();
  leave = null;
});

const runGroups = computed(() => event.value?.runGroups ?? []);
const groupById = computed(() => new Map(runGroups.value.map((g) => [g.id, g])));
const registeredMembers = computed(
  () => new Map(items.value.filter((p) => p.memberId !== null).map((p) => [p.memberId, p])),
);

// Filters
const filter = reactive({ text: '', unpaid: false, notCheckedIn: false, runGroupId: '' });
const shown = computed(() => filterEntries(items.value, filter));
const groupFilterOptions = computed(() => [
  { value: '', label: 'All run groups' },
  { value: 'none', label: 'No run group' },
  ...runGroups.value.map((g) => ({ value: String(g.id), label: g.name })),
]);

// Member search: type a name or number, then register from the results.
const memberQuery = ref('');
/** @typedef {Awaited<ReturnType<typeof participantsApi.searchMembersToRegister>>['items'][number]} FoundMember */
/** @type {import('vue').Ref<FoundMember[]>} */
const memberResults = ref([]);
const searching = ref(false);
/** @type {ReturnType<typeof setTimeout> | undefined} */
let typing;
/** @type {AbortController | null} */
let searchInFlight = null;
watch(memberQuery, (text) => {
  clearTimeout(typing);
  searchInFlight?.abort();
  const q = text.trim();
  if (!q || !club.value) {
    memberResults.value = [];
    searching.value = false;
    return;
  }
  searching.value = true;
  const eventId = event.value?.id;
  if (eventId === undefined) {
    searching.value = false;
    return;
  }
  typing = setTimeout(async () => {
    const controller = new AbortController();
    searchInFlight = controller;
    try {
      const res = await participantsApi.searchMembersToRegister(eventId, q, {
        signal: controller.signal,
      });
      memberResults.value = res.items;
    } catch (err) {
      if (!(err instanceof Error && err.name === 'AbortError')) toasts.error(err);
    } finally {
      if (searchInFlight === controller) searching.value = false;
    }
  }, 200);
});
onBeforeUnmount(() => {
  clearTimeout(typing);
  searchInFlight?.abort();
});

// The register / edit dialog
const dialogOpen = ref(false);
const busy = ref(false);
const formError = ref('');
/** @type {import('vue').Ref<Record<string, string>>} */
const fields = ref({});
const draft = reactive(toEntryForm());
/** @type {import('vue').Ref<number | null>} */
const draftMemberId = ref(null);
/** @type {import('vue').Ref<Participant | null>} */
const editing = ref(null);
const dialogTitle = computed(() =>
  editing.value
    ? `Edit ${editing.value.firstName} ${editing.value.lastName}`
    : draftMemberId.value !== null
      ? `Register ${draft.firstName} ${draft.lastName}`
      : 'New driver',
);

/** @param {FoundMember | null} member */
function startRegister(member) {
  Object.assign(draft, toEntryForm({ member }));
  if (draft.className && !classOptions.value.some((c) => c.value === draft.className)) {
    draft.className = '';
  }
  draftMemberId.value = member?.id ?? null;
  editing.value = null;
  formError.value = '';
  fields.value = {};
  dialogOpen.value = true;
}

/** @param {Participant} entry */
function startEdit(entry) {
  Object.assign(draft, toEntryForm({ entry }));
  draftMemberId.value = entry.memberId;
  editing.value = entry;
  formError.value = '';
  fields.value = {};
  dialogOpen.value = true;
}

/** @param {{ printLabel?: boolean }} [options] */
async function save({ printLabel = false } = {}) {
  const current = event.value;
  if (!current) return;
  const isNew = editing.value === null;
  const { body, errors } = fromEntryForm(draft, { isNew, memberId: draftMemberId.value });
  fields.value = errors;
  if (Object.keys(errors).length > 0) {
    formError.value = 'Please check the highlighted fields';
    return;
  }
  // RG-07 "Save and print label" (P3.8).
  const tab = printLabel ? labelTab() : null;
  busy.value = true;
  formError.value = '';
  try {
    const { participant, seq } = editing.value
      ? await participantsApi.updateParticipant(editing.value.id, body)
      : await participantsApi.register(current.id, body);
    applyResult(seq, () => {
      items.value = upsertEntry(items.value, participant);
    });
    dialogOpen.value = false;
    tab?.show(labelUrl(String(route.params.clubShort), current.id, participant.id));
    toasts.success(
      `${isNew ? 'Registered' : 'Saved'} ${participant.firstName} ${participant.lastName}, car ${participant.carNumber}`,
    );
    if (isNew) memberQuery.value = '';
  } catch (err) {
    tab?.cancel();
    if (err instanceof ApiError && err.fields) fields.value = err.fields;
    formError.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}

/**
 * Inline change from the table. On failure the control goes back to the saved value.
 * @param {Participant} entry
 * @param {Record<string, unknown>} changes
 * @param {Event} domEvent
 */
async function quickUpdate(entry, changes, domEvent) {
  const control = /** @type {HTMLInputElement | HTMLSelectElement} */ (domEvent.target);
  try {
    const { participant, seq } = await participantsApi.updateParticipant(entry.id, changes);
    applyResult(seq, () => {
      items.value = upsertEntry(items.value, participant);
    });
  } catch (err) {
    toasts.error(err);
    if (control instanceof HTMLInputElement && control.type === 'checkbox') {
      control.checked = entry.paid;
    } else if (control instanceof HTMLSelectElement) {
      control.value = control.name === 'class' ? entry.className : String(entry.runGroupId ?? '');
    }
  }
}

/** @param {Event} e */
const selected = (e) => /** @type {HTMLSelectElement} */ (e.target).value;
/** @param {Participant} entry @param {Event} e */
const onClass = (entry, e) => quickUpdate(entry, { className: selected(e) }, e);
/** @param {Participant} entry @param {Event} e */
const onGroup = (entry, e) =>
  quickUpdate(entry, { runGroupId: selected(e) === '' ? null : Number(selected(e)) }, e);
/** @param {Participant} entry @param {Event} e */
const onPaid = (entry, e) =>
  quickUpdate(entry, { paid: /** @type {HTMLInputElement} */ (e.target).checked }, e);

/** @param {Participant} entry */
async function remove(entry) {
  const ok = await confirm.ask({
    title: 'Remove this entry?',
    message: `${entry.firstName} ${entry.lastName}, car ${entry.carNumber}, will be taken off this event.`,
    confirmLabel: 'Remove',
    danger: true,
  });
  if (!ok) return;
  try {
    const { seq } = await participantsApi.deleteParticipant(entry.id);
    applyResult(seq, () => {
      items.value = removeEntry(items.value, entry.id);
    });
    toasts.success(`Removed ${entry.firstName} ${entry.lastName}`);
  } catch (err) {
    toasts.error(err);
  }
}

const summary = computed(() => {
  const total = items.value.length;
  const paid = items.value.filter((p) => p.paid).length;
  return `${total} registered · ${paid} paid`;
});
</script>

<template>
  <section class="stack">
    <p v-if="club && event"><RouterLink :to="`/c/${club.shortName}/events/${event.id}`">← {{ event.name }}</RouterLink></p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <PageHeader title="Registration" :description="summary">
        <template #actions>
          <RouterLink class="btn" :to="`/c/${route.params.clubShort}/events/${event.id}/print`">
            <Printer :size="18" aria-hidden="true" /> Print
          </RouterLink>
          <RouterLink class="btn" :to="`/c/${route.params.clubShort}/events/${event.id}/registration/import`">
            <Upload :size="18" aria-hidden="true" /> Import
          </RouterLink>
          <RouterLink class="btn" :to="`/c/${route.params.clubShort}/events/${event.id}/registration/run-groups`">
            <Layers :size="18" aria-hidden="true" /> Run groups by class
          </RouterLink>
          <button class="btn btn-primary" type="button" @click="startRegister(null)">
            <UserPlus :size="18" aria-hidden="true" /> New driver
          </button>
        </template>
      </PageHeader>

      <div class="card find">
        <label class="search">
          <Search :size="18" aria-hidden="true" />
          <span class="visually-hidden">Find a member to register</span>
          <input v-model="memberQuery" type="search" placeholder="Find a member: name, car number or member number" autocomplete="off" />
        </label>
        <p v-if="searching" class="muted">Searching…</p>
        <p v-else-if="memberQuery.trim() && memberResults.length === 0" class="muted">
          No members match. Use <strong>New driver</strong> to register someone new.
        </p>
        <ul v-if="memberResults.length > 0" class="results" data-testid="member-results">
          <li v-for="member in memberResults" :key="member.id">
            <span>
              <strong>{{ member.lastName }}, {{ member.firstName }}</strong>
              <span class="muted">
                {{ [member.dedicatedNumber && `#${member.dedicatedNumber}`, member.dedicatedClass || member.lastClass].filter(Boolean).join(' · ') }}
              </span>
            </span>
            <span v-if="registeredMembers.get(member.id)" class="muted">
              Registered, car {{ registeredMembers.get(member.id)?.carNumber }}
            </span>
            <button v-else class="btn" type="button" @click="startRegister(member)">Register</button>
          </li>
        </ul>
      </div>

      <div class="filters">
        <label class="search">
          <Search :size="18" aria-hidden="true" />
          <span class="visually-hidden">Filter entries</span>
          <input v-model="filter.text" type="search" placeholder="Filter: name, number or class" autocomplete="off" />
        </label>
        <label class="check"><input v-model="filter.unpaid" type="checkbox" /> Unpaid</label>
        <label class="check"><input v-model="filter.notCheckedIn" type="checkbox" /> Not checked in</label>
        <label class="visually-hidden" for="group-filter">Run group</label>
        <select id="group-filter" v-model="filter.runGroupId" class="select">
          <option v-for="option in groupFilterOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
        </select>
      </div>

      <EmptyState
        v-if="items.length === 0"
        title="No drivers yet"
        text="Find a member above, or register a new driver."
      />
      <p v-else-if="shown.length === 0" class="muted">No entries match the filters.</p>
      <div v-else class="table-scroll">
        <table class="entries" data-testid="entries">
          <thead>
            <tr>
              <th scope="col">Car</th>
              <th scope="col">Driver</th>
              <th scope="col">Class</th>
              <th scope="col">Vehicle</th>
              <th scope="col">Run group</th>
              <th scope="col">Paid</th>
              <th scope="col">Checked in</th>
              <th scope="col"><span class="visually-hidden">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="entry in shown" :key="entry.id" :data-car="entry.carNumber">
              <td class="number">{{ entry.carNumber }}</td>
              <th scope="row">
                {{ entry.lastName }}, {{ entry.firstName }}
                <span v-if="entry.isRookie" class="tag">Rookie</span>
                <span v-if="entry.workerRole" class="muted small">{{ entry.workerRole }}</span>
              </th>
              <td>
                <select
                  class="select"
                  name="class"
                  :value="entry.className"
                  :aria-label="`Class for car ${entry.carNumber}`"
                  @change="onClass(entry, $event)"
                >
                  <option v-if="!classOptions.some((c) => c.value === entry.className)" :value="entry.className">{{ entry.className }}</option>
                  <option v-for="option in classOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
                </select>
              </td>
              <td>{{ entryCarText(entry) }}</td>
              <td>
                <span class="group">
                  <span
                    class="dot"
                    :style="{ background: groupById.get(entry.runGroupId ?? -1)?.color ?? 'transparent' }"
                    aria-hidden="true"
                  />
                  <select
                    class="select"
                    name="group"
                    :value="entry.runGroupId === null ? '' : String(entry.runGroupId)"
                    :aria-label="`Run group for car ${entry.carNumber}`"
                    @change="onGroup(entry, $event)"
                  >
                    <option value="">None</option>
                    <option v-for="group in runGroups" :key="group.id" :value="String(group.id)">{{ group.name }}</option>
                  </select>
                </span>
              </td>
              <td>
                <input
                  type="checkbox"
                  :checked="entry.paid"
                  :aria-label="`Paid, car ${entry.carNumber}`"
                  @change="onPaid(entry, $event)"
                />
              </td>
              <td>{{ entry.checkedIn ? 'Yes' : 'No' }}</td>
              <td class="actions">
                <button class="icon-btn" type="button" :aria-label="`Edit car ${entry.carNumber}`" @click="startEdit(entry)">
                  <Pencil :size="18" aria-hidden="true" />
                </button>
                <button class="icon-btn" type="button" :aria-label="`Remove car ${entry.carNumber}`" @click="remove(entry)">
                  <Trash2 :size="18" aria-hidden="true" />
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <AppDialog v-model:open="dialogOpen" :title="dialogTitle">
        <form class="form wide" novalidate @submit.prevent="save()">
          <p v-if="formError" class="alert" role="alert">{{ formError }}</p>
          <EntryForm
            v-if="dialogOpen"
            :form="draft"
            :fields="fields"
            :event-id="event.id"
            :class-options="classOptions"
            :run-groups="runGroups"
            :is-new="editing === null"
            :member-id="draftMemberId"
            :entry-id="editing?.id ?? null"
          />
          <div class="form-actions">
            <button class="btn" type="button" @click="dialogOpen = false">Cancel</button>
            <button class="btn" type="button" :disabled="busy" @click="save({ printLabel: true })">
              <Printer :size="18" aria-hidden="true" /> {{ editing ? 'Save' : 'Register' }} &amp; print label
            </button>
            <button class="btn btn-primary" type="submit" :disabled="busy">
              {{ editing ? 'Save' : 'Register' }}
            </button>
          </div>
        </form>
      </AppDialog>
    </template>
  </section>
</template>

<style scoped>
.find {
  display: grid;
  gap: var(--space-2);
}
.search {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  max-width: 30rem;
  padding: 0 var(--space-3);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  background: var(--color-surface);
}
.search input {
  flex: 1;
  min-width: 0;
  min-height: var(--tap-target);
  border: 0;
  background: transparent;
  color: var(--color-text);
  font: inherit;
}
.results {
  display: grid;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}
.results li {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;
  padding: var(--space-1) 0;
  border-bottom: var(--border-width) solid var(--color-border);
}
.results li > span:first-child {
  display: grid;
}
.filters {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
}
.check {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  min-height: var(--tap-target);
}
.select {
  min-height: var(--tap-target);
  padding: var(--space-1) var(--space-2);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  background: var(--color-surface);
  color: var(--color-text);
}
.table-scroll {
  /* Positioned, so the visually hidden header text stays inside the scroller instead of widening
     the page on phones. */
  position: relative;
  overflow-x: auto;
}
.entries {
  width: 100%;
  border-collapse: collapse;
}
.entries th,
.entries td {
  padding: var(--space-1) var(--space-2);
  border-bottom: var(--border-width) solid var(--color-border);
  text-align: left;
  white-space: nowrap;
}
.entries .number {
  font-weight: 700;
  font-size: var(--font-size-3);
}
.entries input[type='checkbox'] {
  width: 1.4rem;
  height: 1.4rem;
}
.tag {
  margin-left: var(--space-1);
  padding: 0 var(--space-1);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  font-size: var(--font-size-1);
  font-weight: 600;
}
.small {
  display: block;
  font-size: var(--font-size-1);
  font-weight: 400;
}
.group {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
}
.dot {
  display: inline-block;
  width: 0.8em;
  height: 0.8em;
  border-radius: 50%;
}
.actions {
  display: flex;
  gap: var(--space-1);
}
</style>
