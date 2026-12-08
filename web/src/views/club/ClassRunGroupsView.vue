<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- Run groups by class (phase-03 P3.5, rm's event_rungroupbyclass): pick a run group for each
     class. New registrations use it, and "Save and move drivers" moves the drivers already
     registered. Counts follow registration live, so the groups can be balanced. -->
<script setup>
import { Save, Shuffle } from '@lucide/vue';
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import {
  planApplyClassRunGroups,
  runGroupCounts,
} from '../../../../server/src/domain/classes/runGroups.js';
import { ApiError } from '../../api/client.js';
import * as eventsApi from '../../api/events.js';
import * as participantsApi from '../../api/participants.js';
import EmptyState from '../../components/EmptyState.vue';
import PageHeader from '../../components/PageHeader.vue';
import { EVENTS } from '../../realtime/socket.js';
import { joinStream } from '../../realtime/stream.js';
import { REG_MESSAGES, removeEntry, upsertEntry } from '../../registration.js';
import { useClubsStore } from '../../stores/clubs.js';
import { useConfirmStore } from '../../stores/confirm.js';
import { useToastsStore } from '../../stores/toasts.js';

/** @typedef {import('../../api/participants.js').Participant} Participant */

const route = useRoute();
const clubs = useClubsStore();
const confirm = useConfirmStore();
const toasts = useToastsStore();
const club = computed(() => clubs.byShort(String(route.params.clubShort)));
const base = computed(() => `/c/${route.params.clubShort}/events/${route.params.id}`);

const loading = ref(true);
const error = ref('');
const busy = ref(false);
/** @type {import('vue').Ref<import('../../api/events.js').Event | null>} */
const event = ref(null);
/** @type {import('vue').Ref<import('../../api/events.js').RunGroup[]>} */
const groups = ref([]);
/** @type {import('vue').Ref<{ name: string, paxClass: string }[]>} */
const classes = ref([]);
/** Class name → run group id as text ('' = none). @type {import('vue').Ref<Record<string, string>>} */
const draft = ref({});
/** What the server has, to tell whether there are unsaved changes. */
const saved = ref('{}');
/** Live entries from the registration stream, for the counts. @type {import('vue').Ref<Participant[]>} */
const entries = ref([]);
// True once the entries come from the server (the HTTP list or a stream snapshot). Until then the
// counts would all be zero and the move confirmation would be wrong, so moving waits for it.
const entriesLoaded = ref(false);
let liveSnapshot = false;
/** @type {(() => void) | null} */
let leave = null;
// Bumped on every load and on unmount, so a slow earlier load can't fill in a different event.
let loadCount = 0;

/** @param {import('../../api/events.js').ClassRunGroups} state */
function show(state) {
  groups.value = state.runGroups;
  classes.value = state.classes;
  /** @type {Record<string, string>} */
  const next = {};
  const names = new Map(state.classes.map((c) => [c.name.toLowerCase(), c.name]));
  for (const cls of state.classes) next[cls.name] = '';
  // Only classes still in the season, under the season's spelling.
  for (const item of state.items) {
    const name = names.get(item.className.toLowerCase());
    if (name) next[name] = String(item.runGroupId);
  }
  draft.value = next;
  saved.value = JSON.stringify(next);
}

async function load() {
  const mine = ++loadCount;
  leave?.();
  leave = null;
  loading.value = true;
  error.value = '';
  event.value = null;
  entries.value = [];
  entriesLoaded.value = false;
  liveSnapshot = false;
  try {
    await clubs.load();
    const id = Number(route.params.id);
    const [{ event: found }, state] = await Promise.all([
      eventsApi.getEvent(id),
      eventsApi.getClassRunGroups(id),
    ]);
    if (mine !== loadCount || found.clubId !== club.value?.id) return;
    event.value = found;
    show(state);
    leave = joinStream(found.id, 'reg', EVENTS.REG_INIT, REG_MESSAGES, {
      onInit(snapshot) {
        liveSnapshot = true;
        entries.value = snapshot.items;
        entriesLoaded.value = true;
      },
      onMessage(name, message) {
        // Worker check-in messages share the stream; counts don't need them.
        if (name === EVENTS.REG_REMOVE) entries.value = removeEntry(entries.value, message.id);
        else if (name === EVENTS.REG_UPSERT) {
          entries.value = upsertEntry(entries.value, message.participant);
        }
      },
      onError: (reason) => {
        error.value = `Live counts are off (${reason}). Reload the page to try again.`;
      },
    });
    const list = await participantsApi.listParticipants(found.id);
    if (mine !== loadCount) return;
    if (!liveSnapshot) entries.value = list.items;
    entriesLoaded.value = true;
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

const assignments = computed(() =>
  Object.entries(draft.value)
    .filter(([, group]) => group !== '')
    .map(([className, group]) => ({ className, runGroupId: Number(group) })),
);
const dirty = computed(() => JSON.stringify(draft.value) !== saved.value);
const counts = computed(() => runGroupCounts(entries.value));
const moves = computed(() => planApplyClassRunGroups(entries.value, assignments.value));
const after = computed(() => {
  const target = new Map(moves.value.map((m) => [m.id, m.runGroupId]));
  return runGroupCounts(
    entries.value.map((e) => ({ ...e, runGroupId: target.get(e.id) ?? e.runGroupId })),
  ).byGroup;
});
const totals = computed(() => [
  ...groups.value.map((g) => ({ key: String(g.id), name: g.name, color: g.color })),
  { key: 'none', name: 'No run group', color: 'transparent' },
]);
const groupColor = (/** @type {string} */ id) =>
  groups.value.find((g) => String(g.id) === id)?.color ?? 'transparent';

/**
 * Choose a group for every class in a PAX class at once. The shortcut goes back to "Set…", so
 * picking the same group again after changing one class still works.
 * @param {string} paxClass
 * @param {Event} e
 */
function setPaxClass(paxClass, e) {
  const select = /** @type {HTMLSelectElement} */ (e.target);
  const group = select.value;
  const next = { ...draft.value };
  for (const cls of classes.value) if (cls.paxClass === paxClass) next[cls.name] = group;
  draft.value = next;
  select.value = '';
}
const paxClasses = computed(() => [
  ...new Set(classes.value.map((c) => c.paxClass).filter((p) => p !== '')),
]);

/** @param {boolean} move Also move the drivers already registered. */
async function save(move) {
  const current = event.value;
  if (!current) return;
  if (move) {
    const n = moves.value.length;
    const ok = await confirm.ask({
      title: 'Move registered drivers?',
      message:
        n === 0
          ? 'Every registered driver is already in their class’s run group.'
          : `${n} ${n === 1 ? 'driver moves' : 'drivers move'} to their class’s run group. Drivers in classes without one keep theirs.`,
      confirmLabel: n === 0 ? 'Save' : `Move ${n}`,
    });
    if (!ok) return;
  }
  busy.value = true;
  try {
    if (move) {
      const result = await eventsApi.applyClassRunGroups(current.id, assignments.value);
      show(result);
      toasts.success(
        `Run groups saved; ${result.changed} ${result.changed === 1 ? 'driver' : 'drivers'} moved`,
      );
    } else {
      show(await eventsApi.saveClassRunGroups(current.id, assignments.value));
      toasts.success('Run groups saved for new registrations');
    }
  } catch (err) {
    toasts.error(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="stack">
    <p v-if="club"><RouterLink :to="`${base}/registration`">← Registration</RouterLink></p>
    <p v-if="loading" class="muted">Loading…</p>
    <p v-else-if="error && !event" class="alert" role="alert">{{ error }}</p>
    <EmptyState v-else-if="!event" title="Event not found" message="It may have been deleted." />
    <template v-else>
      <PageHeader
        title="Run groups by class"
        :description="`${event.name}: new registrations go to their class’s run group.`"
      />
      <p v-if="error" class="alert" role="alert">{{ error }}</p>

      <EmptyState
        v-if="classes.length === 0"
        title="No classes"
        message="This event’s season has no classes yet."
      />
      <template v-else>
        <div class="card totals" data-testid="group-totals" aria-live="polite">
          <h2 class="visually-hidden">Drivers per run group</h2>
          <ul>
            <li v-for="total in totals" :key="total.key" :data-group="total.name">
              <span class="dot" :style="{ background: total.color }" aria-hidden="true" />
              <span>{{ total.name }}</span>
              <strong>{{ counts.byGroup[total.key] ?? 0 }}</strong>
              <span v-if="(after[total.key] ?? 0) !== (counts.byGroup[total.key] ?? 0)" class="muted">
                → {{ after[total.key] ?? 0 }}
              </span>
            </li>
          </ul>
          <p class="muted">An arrow shows the count after moving registered drivers.</p>
        </div>

        <div v-if="paxClasses.length > 0" class="pax">
          <span class="muted">Whole PAX class:</span>
          <label v-for="pax in paxClasses" :key="pax" class="pax-pick">
            <span>{{ pax }}</span>
            <select
              class="select"
              :aria-label="`Run group for every ${pax} class`"
              :disabled="busy"
              @change="setPaxClass(pax, $event)"
            >
              <option value="" disabled selected>Set…</option>
              <option v-for="g in groups" :key="g.id" :value="String(g.id)">{{ g.name }}</option>
            </select>
          </label>
        </div>

        <div class="table-scroll">
          <table class="grid" data-testid="class-run-groups">
            <thead>
              <tr>
                <th scope="col">Class</th>
                <th scope="col">Drivers</th>
                <th scope="col">Run group</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="cls in classes" :key="cls.name">
                <th scope="row">
                  {{ cls.name }}
                  <span v-if="cls.paxClass" class="muted">({{ cls.paxClass }})</span>
                </th>
                <td>{{ counts.byClass[cls.name] ?? 0 }}</td>
                <td>
                  <span class="group">
                    <span class="dot" :style="{ background: groupColor(draft[cls.name]) }" aria-hidden="true" />
                    <select
                      v-model="draft[cls.name]"
                      class="select"
                      :aria-label="`Run group for ${cls.name}`"
                      :disabled="busy"
                    >
                      <option value="">None</option>
                      <option v-for="g in groups" :key="g.id" :value="String(g.id)">{{ g.name }}</option>
                    </select>
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="form-actions">
          <button class="btn" type="button" :disabled="busy || !dirty" @click="save(false)">
            <Save :size="18" aria-hidden="true" /> Save
          </button>
          <button
            class="btn btn-primary"
            type="button"
            :disabled="busy || !entriesLoaded"
            @click="save(true)"
          >
            <Shuffle :size="18" aria-hidden="true" /> Save and move drivers
          </button>
        </div>
      </template>
    </template>
  </section>
</template>

<style scoped>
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
  vertical-align: middle;
}
.select {
  min-height: var(--tap-target);
  padding: var(--space-1) var(--space-2);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  background: var(--color-surface);
  color: var(--color-text);
}
.totals ul {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  margin: 0;
  padding: 0;
  list-style: none;
}
.totals li {
  display: flex;
  gap: var(--space-1);
  align-items: center;
}
.pax {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  align-items: center;
}
.pax-pick {
  display: flex;
  gap: var(--space-1);
  align-items: center;
}
.group {
  display: flex;
  gap: var(--space-2);
  align-items: center;
}
.dot {
  display: inline-block;
  flex: none;
  width: 0.8em;
  height: 0.8em;
  border: var(--border-width) solid var(--color-border);
  border-radius: 50%;
}
</style>
