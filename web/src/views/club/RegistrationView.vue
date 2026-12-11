<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- The registration table (phase-03 P3.3): find a member or add a new driver, then fix numbers,
     classes, run groups and payment inline. Changes from other tablets arrive live. UI redesign
     step 7: on a laptop the register panel sits beside the entries and the page fits the window,
     with only the list scrolling; on a tablet the panel sits above the list. -->
<script setup>
import { CircleCheck, CopyPlus, Layers, Pencil, Printer, Trash2, Upload, UserPlus } from '@lucide/vue';
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ApiError } from '../../api/client.js';
import * as eventsApi from '../../api/events.js';
import * as participantsApi from '../../api/participants.js';
import * as seasonsApi from '../../api/seasons.js';
import AppDialog from '../../components/AppDialog.vue';
import DeskHeader from '../../components/DeskHeader.vue';
import EmptyState from '../../components/EmptyState.vue';
import EntryQr from '../../components/EntryQr.vue';
import FilterChips from '../../components/FilterChips.vue';
import SearchField from '../../components/SearchField.vue';
import SelectField from '../../components/SelectField.vue';
import { labelTab } from '../../labelTab.js';
import { linkOptions, previousDayLine } from '../../multiDay.js';
import { labelUrl } from '../../printables.js';
import { EVENTS } from '../../realtime/socket.js';
import { joinStream } from '../../realtime/stream.js';
import {
  entryCarText,
  filterEntries,
  fromEntryForm,
  REG_MESSAGES,
  removeEntry,
  sortEntries,
  toEntryForm,
  upsertEntry,
} from '../../registration.js';
import { useAuthStore } from '../../stores/auth.js';
import { useClubsStore } from '../../stores/clubs.js';
import { useConfirmStore } from '../../stores/confirm.js';
import { useToastsStore } from '../../stores/toasts.js';
import EntryForm from './event/EntryForm.vue';

/** @typedef {import('../../api/participants.js').Participant} Participant */

const route = useRoute();
const clubs = useClubsStore();
const confirm = useConfirmStore();
const toasts = useToastsStore();
const auth = useAuthStore();
const club = computed(() => clubs.byShort(String(route.params.clubShort)));
const base = computed(() => `/c/${route.params.clubShort}/events/${route.params.id}`);

const loading = ref(true);
const error = ref('');
/** @type {import('vue').Ref<import('../../api/events.js').Event | null>} */
const event = ref(null);
/** @type {import('vue').Ref<{ value: string, label: string }[]>} */
const classOptions = ref([]);
/** @type {import('vue').Ref<Participant[]>} */
const items = ref([]);
// On a later day of a multi-day event (phase-14): the day before and its entries.
/** @type {import('vue').Ref<{ id: number, name: string, date: string, dayNumber: number } | null>} */
const previousDayEvent = ref(null);
/** @type {import('vue').Ref<import('../../api/participants.js').PreviousDayEntry[]>} */
const previousItems = ref([]);
const previousById = computed(() => new Map(previousItems.value.map((p) => [p.id, p])));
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
  previousDayEvent.value = null;
  previousItems.value = [];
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
    const [classes, list, before] = await Promise.all([
      seasonsApi.listClasses(found.seasonId),
      participantsApi.listParticipants(found.id),
      found.dayNumber > 1 ? participantsApi.previousDay(found.id) : null,
    ]);
    if (mine !== loadCount) return;
    previousDayEvent.value = before?.event ?? null;
    previousItems.value = before?.items ?? [];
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
const filter = reactive({
  text: '',
  show: /** @type {import('../../registration.js').RegShow} */ ('all'),
  runGroupId: '',
  sort: /** @type {import('../../registration.js').RegSort} */ ('car'),
});
const paidCount = computed(() => items.value.filter((p) => p.paid).length);
const checkedCount = computed(() => items.value.filter((p) => p.checkedIn).length);
const techedCount = computed(() => items.value.filter((p) => p.teched).length);
const showOptions = computed(() => {
  const all = items.value.length;
  return [
    { value: 'all', label: 'All', count: all },
    { value: 'unpaid', label: 'Unpaid', count: all - paidCount.value },
    { value: 'paid', label: 'Paid', count: paidCount.value },
    { value: 'todo', label: 'Not checked in', count: all - checkedCount.value },
    { value: 'checkedIn', label: 'Checked in', count: checkedCount.value },
    { value: 'notTeched', label: 'Not teched', count: all - techedCount.value },
    { value: 'teched', label: 'Teched', count: techedCount.value },
  ];
});
const sortOptions = [
  { value: 'car', label: 'Sort by car number' },
  { value: 'name', label: 'Sort by name' },
  { value: 'runGroup', label: 'Sort by run group' },
  { value: 'class', label: 'Sort by class' },
];
const shown = computed(() =>
  sortEntries(
    filterEntries(items.value, {
      text: filter.text,
      show: filter.show,
      runGroupId: filter.runGroupId,
    }),
    filter.sort,
    runGroups.value,
  ),
);
const filtering = computed(
  () => filter.text !== '' || filter.show !== 'all' || filter.runGroupId !== '',
);
function clearFilters() {
  filter.text = '';
  filter.show = 'all';
  filter.runGroupId = '';
}
const groupFilterOptions = computed(() => [
  { value: '', label: 'All run groups' },
  { value: 'none', label: 'No run group' },
  ...runGroups.value.map((g) => ({ value: String(g.id), label: g.name })),
]);

/** Drivers per run group, for the register panel on a laptop. */
const groupCounts = computed(() => {
  const counts = new Map();
  for (const p of items.value) counts.set(p.runGroupId, (counts.get(p.runGroupId) ?? 0) + 1);
  const rows = runGroups.value.map((g) => ({ name: g.name, color: g.color, count: counts.get(g.id) ?? 0 }));
  const none = counts.get(null) ?? 0;
  if (none > 0) rows.push({ name: 'No run group', color: 'transparent', count: none });
  return rows;
});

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
// The edited entry's entry on the day before ('' for none), on a later day of a multi-day event.
const draftPreviousId = ref('');
const previousOptions = computed(() => [
  { value: '', label: `Not at ${previousDayEvent.value?.name ?? 'the day before'}` },
  ...linkOptions(previousItems.value, items.value, editing.value?.id ?? null).map((p) => ({
    value: String(p.id),
    label: `#${p.carNumber} ${p.firstName} ${p.lastName} (${p.className})`,
  })),
]);
/** @param {Participant} entry */
const dayLine = (entry) =>
  previousDayLine(
    entry,
    entry.previousDayParticipantId === null
      ? undefined
      : previousById.value.get(entry.previousDayParticipantId),
  );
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
  draftPreviousId.value =
    entry.previousDayParticipantId === null ? '' : String(entry.previousDayParticipantId);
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
  if (editing.value && previousDayEvent.value) {
    const chosen = draftPreviousId.value === '' ? null : Number(draftPreviousId.value);
    if (chosen !== editing.value.previousDayParticipantId) {
      Object.assign(body, { previousDayParticipantId: chosen });
    }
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

// Carry the day before's entries in: new entries for drivers not here yet, links for the rest.
const carrying = ref(false);
async function carryOver() {
  const current = event.value;
  const before = previousDayEvent.value;
  if (!current || !before) return;
  const ok = await confirm.ask({
    title: `Carry over from ${before.name}?`,
    message:
      'Every driver of the day before who isn’t entered here yet gets an entry, with the same car, number, class and run group, already paid and teched if they were. Check-in starts again. Drivers already here are linked to their entry of the day before.',
    confirmLabel: 'Carry over',
  });
  if (!ok) return;
  carrying.value = true;
  try {
    const res = await participantsApi.carryOver(current.id);
    const parts = [`${res.created} added`, `${res.linked} linked`];
    if (res.skipped.length > 0) parts.push(`${res.skipped.length} skipped: ${res.skipped.map((x) => x.reason).join('; ')}`);
    toasts.success(`Carried over: ${parts.join(', ')}`);
    previousItems.value = (await participantsApi.previousDay(current.id)).items;
  } catch (err) {
    toasts.error(err);
  } finally {
    carrying.value = false;
  }
}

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
    await removeOnce(entry, false);
  } catch (err) {
    // The driver has finished runs (409). An event manager may remove them anyway, runs and all;
    // anyone else sees why not.
    const scope = { clubId: event.value?.clubId, eventId: event.value?.id };
    if (!(err instanceof ApiError && err.status === 409 && auth.can('events.manage', scope))) {
      toasts.error(err);
      return;
    }
    const really = await confirm.ask({
      title: 'Remove the entry and its runs?',
      message: `${err.message} The results are worked out again without them. This can't be undone.`,
      confirmLabel: 'Remove with runs',
      danger: true,
    });
    if (!really) return;
    try {
      await removeOnce(entry, true);
    } catch (again) {
      toasts.error(again);
    }
  }
}

/** @param {Participant} entry @param {boolean} force */
async function removeOnce(entry, force) {
  const { seq } = await participantsApi.deleteParticipant(entry.id, { force });
  applyResult(seq, () => {
    items.value = removeEntry(items.value, entry.id);
  });
  toasts.success(`Removed ${entry.firstName} ${entry.lastName}`);
}
</script>

<template>
  <section class="reg console-fill">
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <DeskHeader
        title="Registration"
        :done="paidCount"
        :total="items.length"
        label="paid"
        :extra="`${checkedCount} checked in`"
      >
        <template #actions>
          <button v-if="previousDayEvent" class="btn" type="button" :disabled="carrying" @click="carryOver">
            <CopyPlus :size="18" aria-hidden="true" /> Carry over from day {{ previousDayEvent.dayNumber }}
          </button>
          <RouterLink class="btn" :to="`${base}/print`">
            <Printer :size="18" aria-hidden="true" /> Print
          </RouterLink>
          <RouterLink class="btn" :to="`${base}/registration/import`">
            <Upload :size="18" aria-hidden="true" /> Import
          </RouterLink>
          <RouterLink class="btn" :to="`${base}/registration/run-groups`">
            <Layers :size="18" aria-hidden="true" /> Run groups by class
          </RouterLink>
        </template>
      </DeskHeader>

      <div class="reg-grid">
        <section class="card find" aria-labelledby="reg-find-title">
          <h2 id="reg-find-title">Register a driver</h2>
          <div class="find-row">
            <SearchField v-model="memberQuery" label="Find a member to register" placeholder="Name or number" large />
            <button class="btn btn-primary" type="button" @click="startRegister(null)">
              <UserPlus :size="18" aria-hidden="true" /> New driver
            </button>
          </div>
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
          <div v-if="runGroups.length > 0" class="group-counts" data-testid="group-counts">
            <h3>By run group</h3>
            <ul>
              <li v-for="row in groupCounts" :key="row.name">
                <span class="dot" :style="{ background: row.color }" aria-hidden="true" />
                <span class="label">{{ row.name }}</span>
                <strong>{{ row.count }}</strong>
              </li>
            </ul>
          </div>
        </section>

        <section class="card list" aria-labelledby="reg-list-title">
          <h2 id="reg-list-title" class="visually-hidden">Entries</h2>
          <div class="filters">
            <SearchField v-model="filter.text" label="Filter entries" placeholder="Filter: name, number or class" />
            <FilterChips v-model="filter.show" label="Show" :options="showOptions" />
            <label class="visually-hidden" for="group-filter">Run group</label>
            <select id="group-filter" v-model="filter.runGroupId" class="group-filter">
              <option v-for="option in groupFilterOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
            </select>
            <label class="visually-hidden" for="entry-sort">Sort</label>
            <select id="entry-sort" v-model="filter.sort" class="group-filter">
              <option v-for="option in sortOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
            </select>
            <button v-if="filtering" type="button" class="btn" @click="clearFilters">Clear filters</button>
          </div>

          <EmptyState
            v-if="items.length === 0"
            title="No drivers yet"
            text="Find a member, or register a new driver."
          />
          <p v-else-if="shown.length === 0" class="muted">No entries match the filters.</p>
          <div v-else class="table-scroll">
            <table class="entries" data-testid="entries">
              <thead>
                <tr>
                  <th scope="col">Car</th>
                  <th scope="col">Driver and vehicle</th>
                  <th scope="col">Class</th>
                  <th scope="col">Run group</th>
                  <th scope="col">Paid</th>
                  <th scope="col">Check-in</th>
                  <th scope="col"><span class="visually-hidden">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="entry in shown" :key="entry.id" :data-car="entry.carNumber" :class="{ unpaid: !entry.paid }">
                  <td class="number">{{ entry.carNumber }}</td>
                  <th scope="row" class="driver">
                    <span class="name">
                      {{ entry.lastName }}, {{ entry.firstName }}
                      <span v-if="entry.isRookie" class="tag">Rookie</span>
                    </span>
                    <span class="muted small">{{ [entryCarText(entry), entry.workerRole].filter(Boolean).join(' · ') }}</span>
                    <span v-if="previousDayEvent" class="small prev-day" data-testid="previous-day">
                      <template v-if="dayLine(entry).text">
                        Day {{ previousDayEvent.dayNumber }}: {{ dayLine(entry).text }}
                        <span v-if="dayLine(entry).changedClass" class="tag warn">Class changed: no combined class place</span>
                      </template>
                      <span v-else class="muted">Not at day {{ previousDayEvent.dayNumber }}</span>
                    </span>
                  </th>
                  <td>
                    <select
                      name="class"
                      :value="entry.className"
                      :aria-label="`Class for car ${entry.carNumber}`"
                      @change="onClass(entry, $event)"
                    >
                      <option v-if="!classOptions.some((c) => c.value === entry.className)" :value="entry.className">{{ entry.className }}</option>
                      <option v-for="option in classOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
                    </select>
                  </td>
                  <td>
                    <span class="group">
                      <span
                        class="dot"
                        :style="{ background: groupById.get(entry.runGroupId ?? -1)?.color ?? 'transparent' }"
                        aria-hidden="true"
                      />
                      <select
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
                  <td>
                    <span v-if="entry.checkedIn" class="here"><CircleCheck :size="18" aria-hidden="true" /> Here</span>
                    <span v-else class="muted">Not yet</span>
                  </td>
                  <td>
                    <span class="actions">
                      <button class="icon-btn" type="button" :aria-label="`Edit car ${entry.carNumber}`" @click="startEdit(entry)">
                        <Pencil :size="18" aria-hidden="true" />
                      </button>
                      <button class="icon-btn" type="button" :aria-label="`Remove car ${entry.carNumber}`" @click="remove(entry)">
                        <Trash2 :size="18" aria-hidden="true" />
                      </button>
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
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
          <SelectField
            v-if="editing && previousDayEvent"
            v-model="draftPreviousId"
            :label="`Same driver at ${previousDayEvent.name}`"
            :options="previousOptions"
            :error="fields.previousDayParticipantId"
            hint="Their best from each day adds up in the combined results."
          />
          <div v-if="editing" class="entry-code" data-testid="entry-code">
            <EntryQr class="entry-code-qr" :code="editing.entryCode" show-text />
            <p class="muted">
              Entry code. It is on the car label; the Car Queuer and driver check-in can scan it.
            </p>
          </div>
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
.entry-code {
  display: flex;
  gap: var(--space-3);
  align-items: center;
}
.entry-code p {
  margin: 0;
}
.entry-code-qr {
  flex: none;
  width: 6rem;
}
.reg {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.reg-grid {
  display: grid;
  gap: var(--space-3);
  grid-template-columns: minmax(0, 1fr);
}
.card h2 {
  font-size: var(--font-size-3);
}
.find {
  display: grid;
  align-content: start;
  gap: var(--space-2);
}
.results {
  display: grid;
  gap: var(--space-1);
  max-height: 40vh;
  padding: 0;
  margin: 0;
  overflow-y: auto;
  list-style: none;
}
.results li {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  align-items: center;
  justify-content: space-between;
  padding: var(--space-1) 0;
  border-bottom: var(--border-width) solid var(--color-border-subtle);
}
.results li > span:first-child {
  display: grid;
}
.find-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}
.find-row .search-field {
  flex: 1 1 14rem;
}
/* Below a laptop the panel is short (search and New driver in one row), so the list keeps the
   height. */
.group-counts {
  display: none;
}
.group-counts h3 {
  margin-bottom: var(--space-1);
  color: var(--color-text-muted);
  font-size: var(--font-size-1);
  font-weight: 600;
}
.group-counts ul {
  display: grid;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}
.group-counts li {
  display: flex;
  gap: var(--space-2);
  align-items: center;
}
.group-counts .label {
  flex: 1;
}
.group-counts strong {
  font-variant-numeric: tabular-nums;
}
.list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
}
.filters {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  align-items: center;
}
.filters .search-field {
  flex: 1 1 14rem;
}
.group-filter {
  width: auto;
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
  padding: var(--space-1);
  border-bottom: var(--border-width) solid var(--color-border-subtle);
  text-align: left;
  white-space: nowrap;
}
.entries thead th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--color-surface);
  color: var(--color-text-muted);
  font-size: var(--font-size-1);
  font-weight: 600;
}
.entries tbody tr:hover {
  background: var(--color-surface-2);
}
.entries .number {
  font-weight: 700;
  font-size: var(--font-size-3);
  font-variant-numeric: tabular-nums;
}
.driver .name {
  display: block;
}
.entries .driver {
  /* Narrow enough that every column fits a portrait tablet (768 px) in the larger-type themes;
     long names and cars wrap instead. */
  min-width: 9rem;
  white-space: normal;
}
.entries input[type='checkbox'] {
  width: var(--check-size-lg);
  height: var(--check-size-lg);
}
.here {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  color: var(--color-ok);
  font-weight: 600;
}
.tag {
  margin-left: var(--space-1);
  padding: 0 var(--space-1);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  font-size: var(--font-size-1);
  font-weight: 600;
}
.tag.warn {
  border-color: var(--color-warn);
  background: var(--color-warn-soft);
  color: var(--color-text);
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
  flex: none;
  width: 0.8em;
  height: 0.8em;
  border-radius: 50%;
}
.actions {
  display: flex;
  gap: var(--space-1);
}
/* From a tablet up the page fits the window: the register panel and the filters stay put and only
   the entries scroll, under a header row that stays in view. */
@media (min-width: 40rem) {
  .reg {
    flex: 1;
    min-height: 0;
  }
  .reg-grid {
    flex: 1;
    grid-template-rows: auto minmax(0, 1fr);
    min-height: 0;
  }
  .list {
    min-height: 0;
  }
  .table-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
}
/* A laptop: the register panel beside the entries. */
@media (min-width: 75rem) {
  .reg-grid {
    grid-template-columns: minmax(18rem, 24rem) minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
  }
  .find {
    overflow-y: auto;
  }
  .group-counts {
    display: block;
    padding-top: var(--space-2);
    border-top: var(--border-width) solid var(--color-border-subtle);
  }
  .results {
    max-height: none;
  }
}
</style>
