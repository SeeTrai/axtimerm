<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- Time Keeper console (phase-04b P4B.5; rm's timekeeper): the queue, the finished runs and the
     cars on course side by side, with editing and every fix for timing mistakes. Laptop-first,
     but it stacks on a phone. Writes are blocked while the connection is down (open question 2). -->
<script setup>
import {
  ChevronDown,
  ChevronUp,
  CircleHelp,
  Ellipsis,
  Flag,
  Search,
  Trash2,
  UserRoundPlus,
} from '@lucide/vue';
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue';
import * as eventsApi from '../../api/events.js';
import { getHardware } from '../../api/hardware.js';
import * as timingApi from '../../api/timing.js';
import { matchesFor, moveInQueue, QUEUE_MESSAGES } from '../../carQueuer.js';
import AppDialog from '../../components/AppDialog.vue';
import EmptyState from '../../components/EmptyState.vue';
import PageHeader from '../../components/PageHeader.vue';
import SelectField from '../../components/SelectField.vue';
import { useEventEntries } from '../../composables/useEventEntries.js';
import { stateLabel } from '../../hardware.js';
import { EVENTS, useConnectionStatus } from '../../realtime/socket.js';
import { joinStream } from '../../realtime/stream.js';
import { entryCarText, searchEntries } from '../../registration.js';
import { useConfirmStore } from '../../stores/confirm.js';
import { useToastsStore } from '../../stores/toasts.js';
import {
  CHRONO_MESSAGES,
  editBody,
  editKeyAction,
  formatMs,
  PENALTY_LABELS,
  parseTime,
  RECENT_RUNS,
  RESULTS_MESSAGES,
  RUNS_MESSAGES,
  removeRuns,
  sortRuns,
  upsertRuns,
} from '../../timeKeeper.js';

/** @typedef {import('../../carQueuer.js').QueueItem} QueueItem */
/** @typedef {import('../../timeKeeper.js').RunItem} RunItem */
/** @typedef {import('../../timeKeeper.js').Penalty} Penalty */
/** @typedef {import('../../api/participants.js').Participant} Participant */

const confirm = useConfirmStore();
const toasts = useToastsStore();
const { status } = useConnectionStatus();
const { club, event, items: entries, loading, error } = useEventEntries();

/** @type {import('vue').Ref<QueueItem[]>} */
const queue = ref([]);
/** Finished runs, newest first. */
/** @type {import('vue').Ref<RunItem[]>} */
const runs = ref([]);
const showAll = ref(false);
/** Cars on course, oldest start first. */
const onCourse = ref(/** @type {{ at: number }[]} */ ([]));
/** Counted runs so far, by driver (from the results stream). */
const counted = ref(/** @type {Map<number, number>} */ (new Map()));
const busy = ref(false);
const offline = computed(() => status.value !== 'connected');

/** @type {(() => void)[]} */
let leaves = [];
let joined = 0;
/**
 * While "Show all runs" is fetching, the runs the stream changed or removed meanwhile: the fetched
 * copies of those are older and must not replace them.
 * @type {{ touched: Set<number> } | null}
 */
let historyLoad = null;
/** @type {ReturnType<typeof setInterval> | null} */
let eventTimer = null;
/** Session and run group change from other screens; look again this often. */
const EVENT_REFRESH_MS = 30_000;

function leaveAll() {
  for (const leave of leaves) leave();
  leaves = [];
}

watch(
  () => event.value?.id,
  (eventId) => {
    leaveAll();
    const mine = ++joined;
    queue.value = [];
    runs.value = [];
    onCourse.value = [];
    counted.value = new Map();
    showAll.value = false;
    if (!eventId) return;
    leaves = [
      joinStream(eventId, 'queue', EVENTS.QUEUE_INIT, QUEUE_MESSAGES, {
        onInit: (s) => {
          queue.value = s.items;
        },
        onMessage: (_n, m) => {
          queue.value = m.items;
        },
        onError: streamError,
      }),
      joinStream(eventId, 'runs', EVENTS.RUNS_INIT, RUNS_MESSAGES, {
        onInit: (s) => {
          // A (re)sync may have missed removals, so it replaces everything and goes back to the
          // recent runs; "Show all runs" loads the history again.
          historyLoad = null;
          showAll.value = false;
          runs.value = sortRuns(s.items);
          // Session and run group too: nothing pushes their changes.
          refreshEvent();
        },
        onMessage: (name, m) => {
          const ids = name === EVENTS.RUNS_REMOVE ? m.ids : m.items.map((/** @type {RunItem} */ r) => r.id);
          for (const id of ids) historyLoad?.touched.add(id);
          runs.value =
            name === EVENTS.RUNS_REMOVE ? removeRuns(runs.value, m.ids) : upsertRuns(runs.value, m.items);
        },
        onError: streamError,
      }),
      joinStream(eventId, 'chrono', EVENTS.CHRONO_STATE, CHRONO_MESSAGES, {
        onInit: (s) => {
          onCourse.value = s.onCourse;
        },
        onMessage: (_n, m) => {
          onCourse.value = m.onCourse;
        },
        onError: streamError,
      }),
      joinStream(eventId, 'results', EVENTS.RESULTS_INIT, RESULTS_MESSAGES, {
        onInit: (s) => {
          if (mine === joined) counted.value = countedOf(new Map(), s.items);
        },
        onMessage: (_n, m) => {
          counted.value = countedOf(counted.value, m.items);
        },
        onError: streamError,
      }),
    ];
  },
  { immediate: true },
);
eventTimer = setInterval(refreshEvent, EVENT_REFRESH_MS);
// A small timer status (P5.5) when this event is the live one the hardware feeds. Anyone who
// can't read the hardware status just doesn't see it.
/** @type {import('vue').Ref<{ label: string, tone: string } | null>} */
const hardwareBadge = ref(null);
async function checkHardware() {
  if (!event.value?.isLive) {
    hardwareBadge.value = null;
    return;
  }
  try {
    const { status } = await getHardware();
    hardwareBadge.value = status.state === 'disabled' ? null : stateLabel(status.state);
  } catch {
    hardwareBadge.value = null;
  }
}
const hardwareTimer = setInterval(checkHardware, 10000);
watch(() => event.value?.isLive, checkHardware, { immediate: true });

onBeforeUnmount(() => {
  clearInterval(hardwareTimer);
  joined++;
  historyLoad = null;
  leaveAll();
  if (eventTimer) clearInterval(eventTimer);
});

async function refreshEvent() {
  const current = event.value;
  if (!current) return;
  try {
    const { event: got } = await eventsApi.getEvent(current.id);
    if (event.value?.id === got.id) event.value = got;
  } catch {
    // Keep what is shown; the next refresh tries again.
  }
}

/** @param {Map<number, number>} base @param {{ id: number, countedRuns?: number }[]} items */
function countedOf(base, items) {
  const next = new Map(base);
  for (const item of items) next.set(item.id, item.countedRuns ?? 0);
  return next;
}

/** @param {string} code */
function streamError(code) {
  toasts.error(
    code === 'forbidden'
      ? 'You can’t see this event’s timing.'
      : 'Live timing stopped. Reload the page to try again.',
  );
}

const entryById = computed(() => new Map(entries.value.map((p) => [p.id, p])));
const groupById = computed(() => new Map((event.value?.runGroups ?? []).map((g) => [g.id, g])));
const runningGroup = computed(() =>
  event.value?.currentRunGroupId == null ? null : groupById.value.get(event.value.currentRunGroupId),
);
/** @param {number | null | undefined} id */
const groupOf = (id) => (id == null ? undefined : groupById.value.get(id));
/** @param {number} participantId */
const driverOf = (participantId) => entryById.value.get(participantId);
/** @param {number} participantId */
const carText = (participantId) => {
  const p = driverOf(participantId);
  return p ? entryCarText(p) : '';
};
/** @param {number} participantId */
const nameOf = (participantId) => {
  const p = driverOf(participantId);
  return p ? `${p.firstName} ${p.lastName}` : 'Unknown driver';
};
const shownRuns = computed(() => (showAll.value ? runs.value : runs.value.slice(0, RECENT_RUNS)));

/**
 * Runs one write. While the connection is down nothing is sent: the screen would not show what
 * happened, and a time typed blind is how wrong results start.
 * @param {() => Promise<unknown>} write
 * @param {string} [done] Toast on success.
 * @returns {Promise<boolean>}
 */
async function run(write, done) {
  if (offline.value) {
    toasts.error('Not connected. Wait for the connection to come back, then try again.');
    return false;
  }
  if (busy.value) return false;
  busy.value = true;
  try {
    await write();
    if (done) toasts.success(done);
    return true;
  } catch (err) {
    toasts.error(err);
    return false;
  } finally {
    busy.value = false;
  }
}

// --- Show all runs --------------------------------------------------------------------------

const loadingAll = ref(false);
/** Page size for the history; the API takes up to 1,000. */
const HISTORY_PAGE = 1000;

async function loadAllRuns() {
  const current = event.value;
  if (!current || historyLoad) return;
  const load = { touched: new Set() };
  historyLoad = load;
  loadingAll.value = true;
  try {
    /** @type {RunItem[]} */
    const all = [];
    let total = Number.POSITIVE_INFINITY;
    while (all.length < total) {
      const page = await timingApi.listRuns(current.id, {
        status: 'F',
        limit: HISTORY_PAGE,
        offset: all.length,
      });
      if (historyLoad !== load) return;
      total = page.total;
      all.push(...page.items);
      if (page.items.length === 0) break;
    }
    // Runs the stream changed or removed while this was loading keep the stream's version.
    runs.value = upsertRuns(
      runs.value,
      all.filter((r) => !load.touched.has(r.id)),
    );
    showAll.value = true;
  } catch (err) {
    toasts.error(err);
  } finally {
    if (historyLoad === load) {
      historyLoad = null;
      loadingAll.value = false;
    }
  }
}

// --- Session and run group (TK-03, TK-04) ---------------------------------------------------

const sessionOpen = ref(false);
const sessionForm = reactive({ session: '1', runGroupId: '' });
const sessionOptions = computed(() =>
  Array.from({ length: event.value?.sessions ?? 1 }, (_, i) => ({
    value: String(i + 1),
    label: `Session ${i + 1}`,
  })),
);
const groupOptions = computed(() => [
  { value: '', label: 'No run group' },
  ...(event.value?.runGroups ?? []).map((g) => ({ value: String(g.id), label: g.name })),
]);
function openSession() {
  if (!event.value) return;
  sessionForm.session = String(event.value.currentSession);
  sessionForm.runGroupId =
    event.value.currentRunGroupId == null ? '' : String(event.value.currentRunGroupId);
  sessionOpen.value = true;
}
async function saveSession() {
  const current = event.value;
  if (!current) return;
  const ok = await run(async () => {
    const res = await eventsApi.setSession(
      current.id,
      Number(sessionForm.session),
      sessionForm.runGroupId === '' ? null : Number(sessionForm.runGroupId),
    );
    if (event.value?.id === res.event.id) event.value = { ...event.value, ...res.event };
  }, 'Now running updated');
  if (ok) sessionOpen.value = false;
}

// --- Adding to the queue (TK-05) ------------------------------------------------------------

const addText = ref('');
const addMatches = computed(() => {
  const text = addText.value.trim();
  if (!text) return [];
  // Numbers like the Car Queuer; names and classes from 2 letters. Queued drivers are left out.
  const list = /** @type {import('../../carQueuer.js').QueuerEntry[]} */ (
    /** @type {unknown} */ (entries.value)
  );
  return matchesFor(list, queue.value, text).matches.map(
    (m) => /** @type {Participant} */ (/** @type {unknown} */ (m)),
  );
});
/** @param {Participant | null} entry `null` queues an unknown car. */
async function addToQueue(entry) {
  const current = event.value;
  if (!current) return;
  // No toast: the car appears in the queue right away.
  const ok = await run(() =>
    timingApi.queueAdd(current.id, entry ? { participantId: entry.id } : { unknown: true }),
  );
  if (ok) addText.value = '';
}

/** @param {QueueItem} item @param {-1 | 1} delta */
async function move(item, delta) {
  const current = event.value;
  const seen = queue.value.map((q) => q.id);
  const order = moveInQueue(queue.value, item.id, delta);
  if (!current || !order) return;
  await run(() => timingApi.queueOrder(current.id, order, seen));
}

/** @param {QueueItem} item */
/**
 * A car on course drove off without finishing (a DNF). Without this, the next finish would take
 * that car's start and every later time would be wrong until the course is cleared.
 * @param {QueueItem} item
 */
async function leftCourse(item) {
  const ok = await confirm.ask({
    title: `#${item.driver.carNumber} left the course?`,
    message: `${item.driver.firstName} ${item.driver.lastName} gets a DNF for this run and is taken off course, so the next finish goes to the car behind.`,
    confirmLabel: 'Left course (DNF)',
    danger: true,
  });
  if (ok) await run(() => timingApi.leftCourse(item.id), `#${item.driver.carNumber}: DNF, off course`);
}

/** @param {QueueItem} item */
async function unqueue(item) {
  const ok = await confirm.ask({
    title: `Take #${item.driver.carNumber} out of the queue?`,
    message: `${item.driver.firstName} ${item.driver.lastName} can be queued again later.`,
    confirmLabel: 'Remove',
    danger: true,
  });
  if (ok) await run(() => timingApi.queueRemove(item.id));
}

// --- Editing a run (TK-06), and finishing a queued car out of turn ---------------------------

const editOpen = ref(false);
/** @type {import('vue').Ref<{ id: number, status: 'Q' | 'F', rawMs: number, cones: number, penalty: Penalty, participantId: number, label: string } | null>} */
const editing = ref(null);
const editForm = reactive({ time: '', cones: 0, penalty: /** @type {Penalty} */ ('') });
const editError = ref('');
/** @type {import('vue').Ref<HTMLInputElement | null>} */
const timeInput = ref(null);

/** @param {RunItem} r */
function openEdit(r) {
  editing.value = {
    id: r.id,
    status: 'F',
    rawMs: r.rawMs,
    cones: r.cones,
    penalty: r.penalty,
    participantId: r.participantId,
    label: `Run ${r.runNumber}`,
  };
  editForm.time = r.rawMs > 0 ? formatMs(r.rawMs) : '';
  editForm.cones = r.cones;
  editForm.penalty = r.penalty;
  showEdit();
}
/** @param {QueueItem} item */
function openFinish(item) {
  editing.value = {
    id: item.id,
    status: 'Q',
    rawMs: 0,
    // Cones and a penalty can be called in before the car finishes.
    cones: item.cones ?? 0,
    penalty: item.penalty ?? '',
    participantId: item.participantId,
    label: 'Finish this car now',
  };
  editForm.time = '';
  editForm.cones = item.cones ?? 0;
  editForm.penalty = item.penalty ?? '';
  showEdit();
}
async function showEdit() {
  editError.value = '';
  editOpen.value = true;
  await nextTick();
  timeInput.value?.select();
}
/** @param {1 | -1} delta */
function cone(delta) {
  editForm.cones = Math.min(99, Math.max(0, editForm.cones + delta));
}
async function saveEdit() {
  const r = editing.value;
  if (!r) return;
  const result = editBody(r, editForm);
  if (!result.ok) {
    editError.value = result.message;
    return;
  }
  if (await run(() => timingApi.editRun(r.id, result.body), 'Run saved')) editOpen.value = false;
}
/** @param {KeyboardEvent} e */
function onEditKey(e) {
  const action = editKeyAction(e);
  if (!action) return;
  // Enter on a button presses it; elsewhere it saves.
  const target = /** @type {HTMLElement | null} */ (e.target);
  if (action.type === 'save' && target?.closest('button')) return;
  e.preventDefault();
  if (action.type === 'cone') cone(action.delta);
  else if (action.type === 'penalty') editForm.penalty = action.penalty;
  else saveEdit();
}

// --- Run options (TK-08 to TK-12) ------------------------------------------------------------

const optionsOpen = ref(false);
/** @type {import('vue').Ref<RunItem | null>} */
const chosen = ref(null);
/** @param {RunItem} r */
function openOptions(r) {
  chosen.value = r;
  optionsOpen.value = true;
}
/** @param {RunItem} r */
const runTitle = (r) => `Run ${r.runNumber}: #${driverOf(r.participantId)?.carNumber ?? '?'} ${nameOf(r.participantId)}`;

async function deleteForGood() {
  const r = chosen.value;
  if (!r) return;
  optionsOpen.value = false;
  const ok = await confirm.ask({
    title: 'Delete this run for good?',
    message: `${runTitle(r)} (${formatMs(r.rawMs)}) is removed and the event is rescored. Other runs keep their times.`,
    confirmLabel: 'Delete run',
    danger: true,
  });
  if (ok) await run(() => timingApi.deleteRun(r.id), 'Run deleted');
}
async function removeKeepTimes() {
  const r = chosen.value;
  if (!r) return;
  optionsOpen.value = false;
  const ok = await confirm.ask({
    title: 'Remove the driver but keep the times?',
    message: `For a car queued by mistake. ${runTitle(r)} is removed, and its time and every later time move down to the next car.`,
    confirmLabel: 'Remove and shift times',
    danger: true,
  });
  if (ok) await run(() => timingApi.deleteRun(r.id, { keepTimes: true }), 'Driver removed, times kept');
}

function editChosen() {
  optionsOpen.value = false;
  if (chosen.value) openEdit(chosen.value);
}

const swapOpen = ref(false);
const swapText = ref('');
const swapMatches = computed(() =>
  searchEntries(entries.value, swapText.value)
    .filter((p) => p.id !== chosen.value?.participantId)
    .slice(0, 20),
);
function openSwap() {
  optionsOpen.value = false;
  swapText.value = '';
  swapOpen.value = true;
}
/** @param {Participant} p */
async function swapTo(p) {
  const r = chosen.value;
  if (!r) return;
  if (await run(() => timingApi.swapDriver(r.id, p.id), `Run ${r.runNumber} is now #${p.carNumber}`)) {
    swapOpen.value = false;
  }
}

const moveUpOpen = ref(false);
const moveUpTime = ref('');
const moveUpError = ref('');
function openMoveUp() {
  optionsOpen.value = false;
  moveUpTime.value = '';
  moveUpError.value = '';
  moveUpOpen.value = true;
}
async function saveMoveUp() {
  const r = chosen.value;
  const ms = parseTime(moveUpTime.value);
  if (!r) return;
  if (ms === null) {
    moveUpError.value = 'Type the time in seconds, like 45.123';
    return;
  }
  if (await run(() => timingApi.changeTimeMoveUp(r.id, ms), 'Time changed, later times moved up')) {
    moveUpOpen.value = false;
  }
}

// --- Course actions (TK-11, TK-13) ----------------------------------------------------------

/** @type {{ key: string, label: string, title: string, message: string, write: (id: number) => Promise<unknown> }[]} */
const COURSE_ACTIONS = [
  {
    key: 'reset-finish',
    label: 'Reset finish',
    title: 'Someone tripped the finish?',
    message:
      'Erases the latest finish time, sends that car back to the front of the queue and puts its start back on course.',
    write: timingApi.resetFinish,
  },
  {
    key: 'reset-start',
    label: 'Reset start',
    title: 'Undo the last start?',
    message: 'For a false start: the newest car on course is taken off course. No run changes.',
    write: timingApi.resetStart,
  },
  {
    key: 'clear-course',
    label: 'Clear course',
    title: 'Clear every car on course?',
    message: 'Forgets all starts, for example after a red flag. Queued cars and finished runs stay.',
    write: timingApi.clearCourse,
  },
  {
    key: 'recalc',
    label: 'Recalculate',
    title: 'Rescore the whole event?',
    message: 'Recomputes every total, PAX time and ranking. Results update for everyone.',
    write: timingApi.recalc,
  },
];
/** @param {(typeof COURSE_ACTIONS)[number]} action */
async function courseAction(action) {
  const current = event.value;
  if (!current) return;
  const ok = await confirm.ask({ title: action.title, message: action.message, confirmLabel: action.label });
  if (ok) await run(() => action.write(current.id), `${action.label}: done`);
}
</script>

<template>
  <section class="stack keeper wide-console">
    <p v-if="club && event"><RouterLink :to="`/c/${club.shortName}/events/${event.id}`">← {{ event.name }}</RouterLink></p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <PageHeader title="Time Keeper" :description="event.name">
        <template #actions>
          <RouterLink
            v-if="hardwareBadge && club && event"
            class="hardware-badge"
            :class="`tone-${hardwareBadge.tone}`"
            :to="`/c/${club.shortName}/events/${event.id}/hardware`"
            data-testid="hardware-badge"
          >Timer: {{ hardwareBadge.label }}</RouterLink>
          <details class="help">
            <summary class="icon-btn" aria-label="What the Time Keeper does"><CircleHelp :size="20" aria-hidden="true" /></summary>
            <p>
              Make sure the car crossing the finish is the one shown next in the queue, watch that
              times arrive, keep the queue in order, and fix mistakes from a run’s options. In the
              edit box: type the time, <kbd>c</kbd> adds a cone (<kbd>C</kbd> takes one off),
              <kbd>d</kbd> DNF, <kbd>o</kbd> off course, <kbd>r</kbd> rerun, <kbd>n</kbd> none,
              <kbd>Enter</kbd> saves. A car on course that drives off without finishing: press
              <strong>Left course</strong> on it, so the next finish goes to the car behind it.
            </p>
          </details>
        </template>
      </PageHeader>

      <p v-if="offline" class="alert" role="alert" data-testid="offline">
        Not connected. Changes are blocked until the connection is back, so nothing is typed blind.
      </p>

      <div class="now card" data-testid="now-running">
        <span>
          Session {{ event.currentSession }} of {{ event.sessions }}<template v-if="runningGroup">
            · <span class="dot" :style="{ background: runningGroup.color }" aria-hidden="true" />{{ runningGroup.name }}<template v-if="runningGroup.label"> ({{ runningGroup.label }})</template>
          </template>
        </span>
        <button class="btn" type="button" @click="openSession">Change</button>
        <span class="on-course" data-testid="on-course">
          <Flag :size="16" aria-hidden="true" /> {{ onCourse.length }} on course
        </span>
        <span class="course-actions">
          <button v-for="a in COURSE_ACTIONS" :key="a.key" class="btn" type="button" :disabled="busy || offline" @click="courseAction(a)">
            {{ a.label }}
          </button>
        </span>
      </div>

      <div class="columns">
        <section class="column" aria-labelledby="queue-title">
          <h2 id="queue-title">In queue <span class="muted small">({{ queue.length }})</span></h2>
          <ol class="list" data-testid="tk-queue">
            <li v-for="(item, index) in queue" :key="item.id" class="row" :class="{ next: index === 0 }" :data-car="item.driver.carNumber">
              <span class="stripe" :style="{ background: groupOf(item.driver.runGroupId)?.color ?? 'transparent' }" aria-hidden="true" />
              <strong class="num">{{ item.driver.carNumber }}</strong>
              <span class="who">
                {{ item.driver.firstName }} {{ item.driver.lastName }}
                <span class="muted small">
                  {{ item.driver.className }}<template v-if="carText(item.participantId)"> · {{ carText(item.participantId) }}</template> · run {{ item.driverRunNumber }}<template v-if="index < onCourse.length"> · <strong>on course</strong></template>
                </span>
              </span>
              <button class="icon-btn" type="button" :disabled="index === 0 || busy || offline" :aria-label="`Move #${item.driver.carNumber} up`" @click="move(item, -1)">
                <ChevronUp :size="18" aria-hidden="true" />
              </button>
              <button class="icon-btn" type="button" :disabled="index === queue.length - 1 || busy || offline" :aria-label="`Move #${item.driver.carNumber} down`" @click="move(item, 1)">
                <ChevronDown :size="18" aria-hidden="true" />
              </button>
              <button v-if="index < onCourse.length" class="btn small-btn" type="button" :disabled="busy || offline" :aria-label="`#${item.driver.carNumber} left the course (DNF)`" @click="leftCourse(item)">Left course</button>
              <button class="btn small-btn" type="button" :disabled="busy || offline" :aria-label="`Finish #${item.driver.carNumber} now`" @click="openFinish(item)">Finish</button>
              <button class="icon-btn" type="button" :disabled="busy || offline" :aria-label="`Take #${item.driver.carNumber} out of the queue`" @click="unqueue(item)">
                <Trash2 :size="16" aria-hidden="true" />
              </button>
            </li>
          </ol>
          <p v-if="queue.length === 0" class="muted">No cars queued.</p>

          <h3>Add driver to queue</h3>
          <label class="search">
            <Search :size="18" aria-hidden="true" />
            <span class="visually-hidden">Car number, name or class</span>
            <input v-model="addText" type="search" placeholder="Car number, name or class" autocomplete="off" data-testid="tk-add" />
          </label>
          <ul class="list" data-testid="tk-add-matches">
            <li v-for="p in addMatches" :key="p.id">
              <button class="row pick" type="button" :disabled="busy || offline" @click="addToQueue(p)">
                <span class="stripe" :style="{ background: groupOf(p.runGroupId)?.color ?? 'transparent' }" aria-hidden="true" />
                <strong class="num">{{ p.carNumber }}</strong>
                <span class="who">
                  {{ p.firstName }} {{ p.lastName }}
                  <span class="muted small">{{ p.className }}<template v-if="entryCarText(p)"> · {{ entryCarText(p) }}</template> · {{ counted.get(p.id) ?? 0 }} counted</span>
                </span>
              </button>
            </li>
          </ul>
          <button class="btn" type="button" :disabled="busy || offline" @click="addToQueue(null)">
            <UserRoundPlus :size="18" aria-hidden="true" /> Unknown car
          </button>
        </section>

        <section class="column wide" aria-labelledby="runs-title">
          <h2 id="runs-title">{{ showAll ? 'All runs' : 'Recent runs' }}</h2>
          <div class="table-wrap">
          <table class="runs" data-testid="tk-runs">
            <thead>
              <tr><th scope="col">Run</th><th scope="col">Driver</th><th scope="col">Time</th><th scope="col">Cones</th><th scope="col">Result</th><th scope="col"><span class="visually-hidden">Options</span></th></tr>
            </thead>
            <tbody>
              <tr v-for="r in shownRuns" :key="r.id" :data-run="r.runNumber">
                <td>{{ r.runNumber }}</td>
                <td><strong>#{{ driverOf(r.participantId)?.carNumber ?? '?' }}</strong> {{ nameOf(r.participantId) }} <span class="muted small">{{ driverOf(r.participantId)?.className }}</span></td>
                <td>
                  <button class="link-btn time" type="button" :disabled="offline" :aria-label="`Edit run ${r.runNumber}`" @click="openEdit(r)">
                    {{ r.rawMs > 0 ? formatMs(r.rawMs) : '—' }}
                  </button>
                </td>
                <td>{{ r.cones || '' }}</td>
                <td>{{ r.penalty ? PENALTY_LABELS[r.penalty] : '' }}</td>
                <td>
                  <button class="icon-btn" type="button" :disabled="offline" :aria-label="`Options for run ${r.runNumber}`" @click="openOptions(r)">
                    <Ellipsis :size="18" aria-hidden="true" />
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
          </div>
          <p v-if="runs.length === 0" class="muted">No finished runs yet.</p>
          <button v-if="!showAll && runs.length > 0" class="btn" type="button" :disabled="loadingAll" @click="loadAllRuns">{{ loadingAll ? 'Loading…' : 'Show all runs' }}</button>
        </section>
      </div>

      <AppDialog v-model:open="sessionOpen" title="Now running">
        <form class="stack" @submit.prevent="saveSession">
          <SelectField v-model="sessionForm.session" label="Session" :options="sessionOptions" />
          <SelectField v-model="sessionForm.runGroupId" label="Run group on course" :options="groupOptions" />
          <p class="muted small">New cars added to the queue take this session.</p>
          <div class="form-actions">
            <button class="btn" type="button" @click="sessionOpen = false">Cancel</button>
            <button class="btn btn-primary" type="submit" :disabled="busy || offline">Start</button>
          </div>
        </form>
      </AppDialog>

      <AppDialog v-model:open="editOpen" :title="editing ? `${editing.label}: #${driverOf(editing.participantId)?.carNumber ?? '?'} ${nameOf(editing.participantId)}` : 'Edit run'">
        <form class="stack" data-testid="tk-edit" @submit.prevent="saveEdit" @keydown="onEditKey">
          <label class="field">
            <span>Raw time (seconds)</span>
            <input ref="timeInput" v-model="editForm.time" class="time-input" inputmode="decimal" autocomplete="off" placeholder="45.123" />
          </label>
          <div class="cones">
            <span>Cones</span>
            <button class="btn" type="button" aria-label="One cone less" @click="cone(-1)">−1</button>
            <strong aria-live="polite" data-testid="tk-cones">{{ editForm.cones }}</strong>
            <button class="btn" type="button" aria-label="One cone more" @click="cone(1)">+1</button>
          </div>
          <fieldset class="penalty">
            <legend>Result</legend>
            <label v-for="(label, key) in PENALTY_LABELS" :key="key">
              <input v-model="editForm.penalty" type="radio" name="penalty" :value="key" />
              {{ label }}
            </label>
          </fieldset>
          <p v-if="editError" class="alert" role="alert">{{ editError }}</p>
          <div class="form-actions">
            <button class="btn" type="button" @click="editOpen = false">Cancel</button>
            <button class="btn btn-primary" type="submit" :disabled="busy || offline">{{ editing?.status === 'Q' ? 'Finish & save run' : 'Save run' }}</button>
          </div>
        </form>
      </AppDialog>

      <AppDialog v-model:open="optionsOpen" :title="chosen ? runTitle(chosen) : 'Run options'">
        <div class="stack options">
          <button class="btn" type="button" @click="editChosen">Edit time, cones and result</button>
          <button class="btn" type="button" @click="openSwap">Swap the car/driver of this run</button>
          <button class="btn" type="button" @click="openMoveUp">Change this driver’s time and move the times up</button>
          <button class="btn" type="button" @click="removeKeepTimes">Remove driver but keep times</button>
          <button class="btn btn-danger" type="button" @click="deleteForGood">Permanently delete run</button>
          <div class="form-actions">
            <button class="btn" type="button" @click="optionsOpen = false">Close</button>
          </div>
        </div>
      </AppDialog>

      <AppDialog v-model:open="swapOpen" title="Who really drove this run?">
        <div class="stack">
          <label class="search">
            <Search :size="18" aria-hidden="true" />
            <span class="visually-hidden">Find a driver</span>
            <input v-model="swapText" type="search" placeholder="Car number or name" autocomplete="off" />
          </label>
          <ul class="list swap-list" data-testid="tk-swap-matches">
            <li v-for="p in swapMatches" :key="p.id">
              <button class="row pick" type="button" :disabled="busy || offline" @click="swapTo(p)">
                <strong class="num">{{ p.carNumber }}</strong>
                <span class="who">{{ p.firstName }} {{ p.lastName }} <span class="muted small">{{ p.className }}</span></span>
              </button>
            </li>
          </ul>
          <div class="form-actions">
            <button class="btn" type="button" @click="swapOpen = false">Cancel</button>
          </div>
        </div>
      </AppDialog>

      <AppDialog v-model:open="moveUpOpen" title="Change the time and move the times up">
        <form class="stack" @submit.prevent="saveMoveUp">
          <p class="muted small">
            The timer missed a time. Type this run’s real time; its old time and every later time move up to the next car.
          </p>
          <label class="field">
            <span>Correct time (seconds)</span>
            <input v-model="moveUpTime" class="time-input" inputmode="decimal" autocomplete="off" placeholder="45.123" />
          </label>
          <p v-if="moveUpError" class="alert" role="alert">{{ moveUpError }}</p>
          <div class="form-actions">
            <button class="btn" type="button" @click="moveUpOpen = false">Cancel</button>
            <button class="btn btn-primary" type="submit" :disabled="busy || offline">Change and move up</button>
          </div>
        </form>
      </AppDialog>
    </template>
  </section>
</template>

<style scoped>
.hardware-badge {
  align-self: center;
  padding: var(--space-1) var(--space-2);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  font-weight: 600;
  text-decoration: none;
}
.hardware-badge.tone-ok {
  border-color: var(--color-ok);
  color: var(--color-ok);
}
.hardware-badge.tone-warn {
  border-color: var(--color-warn);
  color: var(--color-warn);
}
.hardware-badge.tone-bad {
  border-color: var(--color-danger);
  color: var(--color-danger);
}
.now {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
  font-weight: 600;
}
.course-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin-left: auto;
}
.on-course {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
}
.dot {
  display: inline-block;
  width: 0.8em;
  height: 0.8em;
  margin-right: var(--space-1);
  border: var(--border-width) solid var(--color-border);
  border-radius: 50%;
}
.help summary {
  list-style: none;
  cursor: pointer;
}
.help p {
  max-width: 28rem;
}
.columns {
  display: grid;
  gap: var(--space-4);
  grid-template-columns: minmax(0, 1fr);
}
@media (min-width: 60rem) {
  .columns {
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
  }
}
.column {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-2);
  align-content: start;
}
.column h2,
.column h3 {
  margin: 0;
}
.list {
  display: grid;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}
.row {
  display: flex;
  min-width: 0;
  gap: var(--space-2);
  align-items: center;
  width: 100%;
  min-height: var(--tap-target);
  padding: var(--space-1) var(--space-2);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  text-align: left;
}
.row.next {
  border-color: var(--color-accent);
  border-width: calc(var(--border-width) * 2);
}
.pick {
  cursor: pointer;
}
.stripe {
  flex: none;
  align-self: stretch;
  width: var(--space-1);
  border-radius: var(--radius-1);
}
.num {
  min-width: 3ch;
  font-size: var(--font-size-3);
}
.who {
  display: grid;
  flex: 1;
  min-width: 0;
}
.small {
  font-size: var(--font-size-1);
}
.small-btn {
  min-height: auto;
  padding: var(--space-1) var(--space-2);
}
.search {
  display: flex;
  gap: var(--space-2);
  align-items: center;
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
.table-wrap {
  overflow-x: auto;
}
.runs {
  width: 100%;
  border-collapse: collapse;
}
.runs th,
.runs td {
  padding: var(--space-1) var(--space-2);
  border-bottom: var(--border-width) solid var(--color-border);
  text-align: left;
}
.link-btn {
  padding: 0;
  border: 0;
  background: none;
  color: var(--color-focus);
  font: inherit;
  text-decoration: underline;
  cursor: pointer;
}
.time {
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}
.field {
  display: grid;
  gap: var(--space-1);
}
.time-input {
  min-height: var(--tap-target);
  padding: 0 var(--space-3);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-4);
  font-variant-numeric: tabular-nums;
}
.cones {
  display: flex;
  gap: var(--space-3);
  align-items: center;
}
.cones strong {
  min-width: 2ch;
  font-size: var(--font-size-4);
  text-align: center;
}
.penalty {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-3);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
}
.options .btn {
  justify-content: flex-start;
}
.swap-list {
  max-height: 50vh;
  overflow-y: auto;
}
</style>
