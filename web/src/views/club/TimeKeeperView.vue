<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Time Keeper console (phase-04b P4B.5; rm's timekeeper), redesigned in UI redesign step 2:
     the queue with the cars on course, the finished runs with cones fixed in the row, and the last
     finish with one-key fixes, all on one screen without scrolling. Three columns on a laptop, a
     compact arrangement for half a laptop or a tablet, stacked on a phone. Shortcuts are
     configurable (left- or right-hand presets), and the queue reorders by drag and drop. Writes are
     blocked while the connection is down (open question 2). -->
<script setup>
import {
  CircleHelp,
  Ellipsis,
  Flag,
  GripVertical,
  Keyboard,
  Trash2,
  UserRoundPlus,
} from '@lucide/vue';
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import * as eventsApi from '../../api/events.js';
import { getHardware } from '../../api/hardware.js';
import * as participantsApi from '../../api/participants.js';
import * as timingApi from '../../api/timing.js';
import { matchesFor, moveInQueue, moveToIndex, QUEUE_MESSAGES } from '../../carQueuer.js';
import AppDialog from '../../components/AppDialog.vue';
import EmptyState from '../../components/EmptyState.vue';
import OutOfGroupTag from '../../components/OutOfGroupTag.vue';
import RunningClock from '../../components/RunningClock.vue';
import SearchField from '../../components/SearchField.vue';
import SelectField from '../../components/SelectField.vue';
import { useEventEntries } from '../../composables/useEventEntries.js';
import { timerBadge } from '../../hardware.js';
import { EVENTS, useConnectionStatus } from '../../realtime/socket.js';
import { joinStream } from '../../realtime/stream.js';
import { entryCarText, searchEntries } from '../../registration.js';
import {
  ignoreStorageKey,
  isOutOfGroup,
  parseGroupCheck,
  suggestedSession,
  switchSuggestion,
} from '../../runGroupCheck.js';
import {
  clashingKeys,
  defaultShortcuts,
  keyLabel,
  parseShortcuts,
  SHORTCUT_ACTIONS,
  SHORTCUT_PRESETS,
  SHORTCUTS_STORAGE_KEY,
  shortcutAction,
  withKey,
} from '../../shortcuts.js';
import { useConfirmStore } from '../../stores/confirm.js';
import { useToastsStore } from '../../stores/toasts.js';
import {
  CHRONO_MESSAGES,
  countedRunsOf,
  editBody,
  editKeyAction,
  formatMs,
  PENALTY_LABELS,
  parseTime,
  quickFix,
  RECENT_RUNS,
  RESULTS_MESSAGES,
  RUNS_MESSAGES,
  removeRuns,
  resultChange,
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
/** The server's clock minus this device's, for the running clocks. */
const clockOffset = ref(0);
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
          if (typeof s.serverTime === 'number') clockOffset.value = s.serverTime - Date.now();
        },
        onMessage: (_n, m) => {
          onCourse.value = m.onCourse;
          if (typeof m.serverTime === 'number') clockOffset.value = m.serverTime - Date.now();
        },
        onError: streamError,
      }),
      joinStream(eventId, 'results', EVENTS.RESULTS_INIT, RESULTS_MESSAGES, {
        onInit: (s) => {
          if (mine === joined) counted.value = countedRunsOf(new Map(), s.items);
        },
        onMessage: (_n, m) => {
          counted.value = countedRunsOf(counted.value, m.items);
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
    hardwareBadge.value = timerBadge(status);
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
/** The newest finish: the run the one-key fixes change. */
const lastRun = computed(() => runs.value[0] ?? null);
/** @param {RunItem} r */
const totalText = (r) => (r.totalMs > 0 ? formatMs(r.totalMs) : r.rawMs > 0 ? formatMs(r.rawMs) : '—');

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

// --- Noticing a forgotten run group change ------------------------------------------------
// A queued car from another run group is flagged in its row. Two in a row at the back of the line
// from the same other group suggest that group's heat is lining up: the banner offers the switch.
// "Ignore" (per driver) and "Not yet" are kept on this computer, per event.

const groupCheck = ref(parseGroupCheck(null));
watch(
  () => event.value?.id,
  (eventId) => {
    groupCheck.value = parseGroupCheck(
      eventId ? storage()?.getItem(ignoreStorageKey(eventId)) : null,
    );
  },
  { immediate: true },
);
const ignoredDrivers = computed(() => new Set(groupCheck.value.ignored));
/** @param {typeof groupCheck.value} next */
function saveGroupCheck(next) {
  groupCheck.value = next;
  if (event.value) storage()?.setItem(ignoreStorageKey(event.value.id), JSON.stringify(next));
}
/**
 * A queued car's driver's run group as it is now: registration may have moved the driver since
 * the car was queued (the queue stream keeps the older copy).
 * @param {QueueItem} item
 */
function driverGroupId(item) {
  const p = driverOf(item.participantId);
  return p ? p.runGroupId : item.driver.runGroupId;
}
/** @param {QueueItem} item */
const outOfGroup = (item) =>
  !ignoredDrivers.value.has(item.participantId) &&
  isOutOfGroup(driverGroupId(item), event.value?.currentRunGroupId);
const groupSuggestion = computed(() => {
  const s = switchSuggestion(queue.value, event.value?.currentRunGroupId, driverGroupId, {
    ignored: ignoredDrivers.value,
    notYet: groupCheck.value.notYet,
  });
  const group = s ? groupOf(s.groupId) : undefined;
  return s && group ? { ...s, group } : null;
});
function switchToSuggested() {
  const s = groupSuggestion.value;
  if (!s || !event.value) return;
  openSession();
  sessionForm.session = String(suggestedSession(event.value));
  sessionForm.runGroupId = String(s.groupId);
}
function notYet() {
  const s = groupSuggestion.value;
  if (s) saveGroupCheck({ ...groupCheck.value, notYet: { groupId: s.groupId, runIds: s.runIds } });
}
/** @param {QueueItem} item */
async function moveToRunningGroup(item) {
  const group = runningGroup.value;
  if (!group) return;
  await run(
    () => participantsApi.updateParticipant(item.participantId, { runGroupId: group.id }),
    `#${item.driver.carNumber} moved to ${group.name}`,
  );
}
/**
 * Closes the row menu a choice was made in: the row changes, so the menu has done its job.
 * @param {Event} e
 */
function closeMenu(e) {
  const menu = /** @type {HTMLElement | null} */ (e.currentTarget)?.closest('details');
  if (menu) menu.open = false;
}
/** @param {QueueItem} item */
function ignoreGroup(item) {
  if (ignoredDrivers.value.has(item.participantId)) return;
  saveGroupCheck({
    ...groupCheck.value,
    ignored: [...groupCheck.value.ignored, item.participantId],
  });
  toasts.push(`#${item.driver.carNumber}’s run group won’t be flagged again at this event`);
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
/** The run whose options are open, by id: the summary follows the stream while the dialog is open. */
const chosenId = ref(/** @type {number | null} */ (null));
/** The chosen run when it was opened, for the dialogs that follow if the stream removes it. */
const chosenSnapshot = ref(/** @type {RunItem | null} */ (null));
const chosen = computed(
  () => runs.value.find((r) => r.id === chosenId.value) ?? chosenSnapshot.value,
);
// Another screen deleted the run while its options were open: nothing left to act on.
watch(
  () => chosenId.value !== null && !runs.value.some((r) => r.id === chosenId.value),
  (gone) => {
    if (gone && optionsOpen.value) optionsOpen.value = false;
  },
);
/** @param {RunItem} r */
function openOptions(r) {
  chosenId.value = r.id;
  chosenSnapshot.value = r;
  optionsOpen.value = true;
}
/** @param {RunItem} r */
const runTitle = (r) => `Run ${r.runNumber} · #${driverOf(r.participantId)?.carNumber ?? '?'} ${nameOf(r.participantId)}`;
/** The chosen run's driver line: class, car and which of the driver's runs it is. */
const chosenFacts = computed(() => {
  const r = chosen.value;
  if (!r) return '';
  const p = driverOf(r.participantId);
  return [p?.className, p ? entryCarText(p) : '', `their run ${r.driverRunNumber}`]
    .filter(Boolean)
    .join(' · ');
});
/** The cone penalty, for "2 cones (+4.000)". */
const conePenaltyMs = computed(() => event.value?.conePenaltyMs ?? 0);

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

// --- One-key fixes on a finished run (UI redesign, step 2) ------------------------------------

/**
 * A cone more or less, or a DNF or rerun toggled, straight from the run's row or the last-finish
 * card: the most common corrections at the timing table, without opening the edit dialog.
 * @param {RunItem} r
 * @param {import('../../timeKeeper.js').QuickFix} fix
 */
async function applyFix(r, fix) {
  const body = quickFix(r, fix);
  if (!body) return;
  // Cones go through the cone call as a delta, like the Cone Counter's +/-: an edit would replace
  // every station's count with one total, and a station's later correction would then add up wrong.
  if ('delta' in body) {
    await run(() => timingApi.setCones(r.id, body));
    return;
  }
  // A result change says what it did, with Undo: a tap beside the cone buttons is easy to miss.
  const change = resultChange(r, body.penalty);
  if (await run(() => timingApi.editRun(r.id, body))) {
    toasts.push(change.message, {
      kind: 'success',
      timeoutMs: 8000,
      action: { label: 'Undo', run: () => undoResult(r, body.penalty, change.undo) },
    });
  }
}
/**
 * Takes a one-tap result change back, unless the run has changed result since (another tap, or
 * another screen): a toast still showing must not undo a later fix.
 * @param {RunItem} r
 * @param {Penalty} set The result the tap set.
 * @param {{ penalty: Penalty }} undo
 */
async function undoResult(r, set, undo) {
  const now = runs.value.find((x) => x.id === r.id);
  if (!now || now.penalty !== set) {
    toasts.push(`Run ${r.runNumber} changed since, so nothing was undone`);
    return;
  }
  await run(() => timingApi.editRun(r.id, undo));
}
/**
 * A result picked in the run's options. No Undo toast: the dialog is modal, so a toast behind it
 * can't be pressed, and the picker itself shows the result and takes it back in one tap.
 * @param {RunItem} r
 * @param {Penalty} penalty
 */
async function setResult(r, penalty) {
  if (r.penalty === penalty) return;
  await run(() => timingApi.editRun(r.id, { penalty }));
}

// --- Drag and drop in the queue -------------------------------------------------------------

/**
 * The car being dragged by its grip, and where it would land. Pointer events, so a mouse, a pen
 * and a finger on a tablet all work; the up and down buttons in the row's menu stay for keyboards.
 * @type {import('vue').Ref<{ id: number, from: number, over: number } | null>}
 */
const drag = ref(null);
/** The queue order when the drag started: sent as the order seen, so the server refuses a stale move. */
let dragSeen = /** @type {number[]} */ ([]);
// A finish or another screen changing the queue mid-drag would make the drop index point at a
// different car: drop the drag instead.
watch(
  () => queue.value.map((q) => q.id).join(','),
  () => {
    drag.value = null;
  },
);
/** @param {PointerEvent} e @param {QueueItem} item @param {number} index */
function dragStart(e, item, index) {
  if (busy.value || offline.value || e.button > 0) return;
  e.preventDefault();
  /** @type {HTMLElement} */ (e.currentTarget).setPointerCapture?.(e.pointerId);
  dragSeen = queue.value.map((q) => q.id);
  drag.value = { id: item.id, from: index, over: index };
}
/** @param {PointerEvent} e */
function dragMove(e) {
  if (!drag.value) return;
  const row = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-queue-index]');
  if (row instanceof HTMLElement) drag.value.over = Number(row.dataset.queueIndex);
}
async function dragEnd() {
  const d = drag.value;
  drag.value = null;
  const current = event.value;
  if (!d || !current) return;
  const order = moveToIndex(queue.value, d.id, d.over);
  if (order) await run(() => timingApi.queueOrder(current.id, order, dragSeen));
}
function dragCancel() {
  drag.value = null;
}

// --- Keyboard shortcuts (configurable, kept on this computer) -------------------------------

/** @returns {Storage | null} */
function storage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
const shortcuts = ref(parseShortcuts(storage()?.getItem(SHORTCUTS_STORAGE_KEY)));
const keyHints = computed(() =>
  SHORTCUT_ACTIONS.map((a) => ({ ...a, key: keyLabel(shortcuts.value.keys[a.id]) })),
);
/** @param {import('../../shortcuts.js').ShortcutAction} id */
const keyOf = (id) => keyLabel(shortcuts.value.keys[id]);

/** @type {import('vue').Ref<HTMLElement | null>} */
const root = ref(null);
function focusAdd() {
  const input = root.value?.querySelector('[data-testid="tk-add"]');
  if (input instanceof HTMLInputElement) input.focus();
}

/** @param {KeyboardEvent} e */
function onShortcut(e) {
  if (e.defaultPrevented || e.repeat) return;
  // Typing in a box, or any open dialog (they have their own keys), wins.
  if (document.querySelector('dialog[open]')) return;
  const target = /** @type {HTMLElement | null} */ (e.target);
  if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
  if (!shortcuts.value.enabled) return;
  const action = shortcutAction(e, shortcuts.value.keys);
  if (!action) return;
  e.preventDefault();
  const last = lastRun.value;
  if (action === 'finish') {
    if (queue.value[0]) openFinish(queue.value[0]);
  } else if (action === 'edit') {
    if (last) openEdit(last);
  } else if (action === 'add') {
    focusAdd();
  } else if (last) {
    applyFix(last, action);
  }
}
onMounted(() => {
  window.addEventListener('keydown', onShortcut);
  window.addEventListener('keydown', onCaptureKey, true);
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onShortcut);
  window.removeEventListener('keydown', onCaptureKey, true);
});

const keysOpen = ref(false);
/** @type {import('vue').Ref<import('../../shortcuts.js').ShortcutSettings>} */
const keysDraft = ref(defaultShortcuts());
/** The action waiting for its new key, if any. */
const capturing = ref(/** @type {import('../../shortcuts.js').ShortcutAction | null} */ (null));
const draftClashes = computed(() => clashingKeys(keysDraft.value.keys));
function openKeys() {
  keysDraft.value = { ...shortcuts.value, keys: { ...shortcuts.value.keys } };
  capturing.value = null;
  keysOpen.value = true;
}
/** @param {'left' | 'right'} preset */
function usePreset(preset) {
  keysDraft.value = { ...keysDraft.value, preset, keys: { ...SHORTCUT_PRESETS[preset] } };
  capturing.value = null;
}
/**
 * The next key press while a shortcut waits for its new key. Listens on the window before
 * anything else (capture phase), so the key never reaches the dialog's buttons.
 * @param {KeyboardEvent} e
 */
function onCaptureKey(e) {
  const action = capturing.value;
  if (!action || !keysOpen.value) return;
  if (e.key === 'Tab') return;
  e.preventDefault();
  e.stopPropagation();
  if (e.key === 'Escape') {
    capturing.value = null;
    return;
  }
  const next = withKey(keysDraft.value, action, e.key);
  if (next) {
    keysDraft.value = next;
    capturing.value = null;
  }
}
function saveKeys() {
  if (draftClashes.value.length > 0) return;
  shortcuts.value = keysDraft.value;
  storage()?.setItem(SHORTCUTS_STORAGE_KEY, JSON.stringify(keysDraft.value));
  keysOpen.value = false;
  toasts.success('Keyboard shortcuts saved on this computer');
}
</script>

<template>
  <section ref="root" class="keeper console-fill">
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />
    <template v-else>
      <div class="tk-toolbar">
        <h1>Time Keeper</h1>
        <div class="now" data-testid="now-running">
          <span class="dot" :style="{ background: runningGroup?.color ?? 'transparent' }" aria-hidden="true" />
          <span>Session {{ event.currentSession }} of {{ event.sessions }}<template v-if="runningGroup"> · {{ runningGroup.name }}<template v-if="runningGroup.label"> ({{ runningGroup.label }})</template></template></span>
          <button class="btn btn-quiet btn-small" type="button" @click="openSession">Change</button>
        </div>
        <span class="on-course" data-testid="on-course">
          <Flag :size="16" aria-hidden="true" /> {{ onCourse.length }} on course
        </span>
        <RouterLink
          v-if="hardwareBadge && club && event"
          class="hardware-badge"
          :class="`tone-${hardwareBadge.tone}`"
          :to="`/c/${club.shortName}/events/${event.id}/hardware`"
          data-testid="hardware-badge"
        >Timer: {{ hardwareBadge.label }}</RouterLink>
        <span class="spacer" />
        <button class="btn btn-quiet tk-keys-btn" type="button" aria-label="Keyboard shortcuts" data-testid="tk-keys" @click="openKeys">
          <Keyboard :size="18" aria-hidden="true" /> <span class="keys-label">Shortcuts</span>
        </button>
        <details class="help">
          <summary class="icon-btn" aria-label="What the Time Keeper does"><CircleHelp :size="20" aria-hidden="true" /></summary>
          <p>
            Make sure the car crossing the finish is the one shown next in the queue, watch that
            times arrive, keep the queue in order (drag a car by its grip), and fix mistakes on the
            last finish or from a run’s options. A car on course that drives off without finishing:
            press <strong>Left course</strong> on it, so the next finish goes to the car behind it.
            In the edit box: type the time, <kbd>c</kbd> adds a cone (<kbd>C</kbd> takes one off),
            <kbd>d</kbd> DNF, <kbd>o</kbd> off course, <kbd>r</kbd> rerun, <kbd>n</kbd> none,
            <kbd>Enter</kbd> saves.
          </p>
        </details>
      </div>

      <p v-if="offline" class="alert" role="alert" data-testid="offline">
        Not connected. Changes are blocked until the connection is back, so nothing is typed blind.
      </p>

      <div class="tk-grid">
        <section class="panel tk-queue-panel" aria-labelledby="queue-title">
          <header class="panel-head">
            <h2 id="queue-title">Queue <span class="count">{{ queue.length }}</span></h2>
            <span v-if="queue.length > 1" class="hint">Drag a car by its grip to reorder</span>
          </header>
          <div v-if="groupSuggestion" class="group-switch" role="status" data-testid="group-switch">
            <span class="dot" :style="{ background: groupSuggestion.group.color }" aria-hidden="true" />
            <span class="group-switch-text">
              <strong>{{ groupSuggestion.count }} {{ groupSuggestion.group.name }} cars queued.</strong>
              Did {{ groupSuggestion.group.name }} go out?
            </span>
            <span class="group-switch-actions">
              <button class="btn btn-small btn-primary" type="button" :disabled="offline" @click="switchToSuggested">Switch to {{ groupSuggestion.group.name }}</button>
              <button class="btn btn-small btn-quiet" type="button" @click="notYet">Not yet</button>
            </span>
          </div>
          <ol class="queue-list" data-testid="tk-queue">
            <li
              v-for="(item, index) in queue"
              :key="item.id"
              class="q-row"
              :class="{ next: index === 0, 'on-course-row': index < onCourse.length, dragging: drag?.id === item.id, 'drop-here': drag && drag.over === index && drag.id !== item.id }"
              :data-car="item.driver.carNumber"
              :data-queue-index="index"
            >
              <span
                class="grip"
                :class="{ disabled: busy || offline || queue.length < 2 }"
                :aria-label="`Drag #${item.driver.carNumber} to reorder`"
                role="img"
                @pointerdown="dragStart($event, item, index)"
                @pointermove="dragMove"
                @pointerup="dragEnd"
                @pointercancel="dragCancel"
              ><GripVertical :size="16" aria-hidden="true" /></span>
              <span class="stripe" :style="{ background: groupOf(driverGroupId(item))?.color ?? 'transparent' }" aria-hidden="true" />
              <strong class="num">{{ item.driver.carNumber }}</strong>
              <span class="who">
                <span class="name">{{ item.driver.firstName }} {{ item.driver.lastName }} <OutOfGroupTag v-if="outOfGroup(item) && groupOf(driverGroupId(item))" :group="groupOf(driverGroupId(item))" :running="runningGroup" /></span>
                <span class="meta">
                  <template v-if="index < onCourse.length">On course <RunningClock :start="onCourse[index]" :offset="clockOffset" /> · </template>{{ item.driver.className }}<template v-if="carText(item.participantId)"> · {{ carText(item.participantId) }}</template> · run {{ item.driverRunNumber }}
                </span>
              </span>
              <span class="q-actions">
                <button v-if="index < onCourse.length" class="btn btn-small" type="button" :disabled="busy || offline" :aria-label="`#${item.driver.carNumber} left the course (DNF)`" @click="leftCourse(item)">Left course</button>
                <!-- The next car to finish gets the button; finishing another car out of turn is
                     rare, so it waits in the row's menu. -->
                <button v-if="index === 0" class="btn btn-small btn-primary" type="button" :disabled="busy || offline" :aria-label="`Finish #${item.driver.carNumber} now`" @click="openFinish(item)">Finish <kbd class="on-primary">{{ keyOf('finish') }}</kbd></button>
                <details class="row-menu">
                <summary class="icon-btn" :aria-label="`More for #${item.driver.carNumber}`"><Ellipsis :size="18" aria-hidden="true" /></summary>
                <div class="row-menu-list">
                  <button v-if="index > 0" class="btn" type="button" :disabled="busy || offline" :aria-label="`Finish #${item.driver.carNumber} now`" @click="openFinish(item)">Finish now (out of turn)</button>
                  <button class="btn" type="button" :disabled="index === 0 || busy || offline" :aria-label="`Move #${item.driver.carNumber} up`" @click="move(item, -1)">Move up</button>
                  <button class="btn" type="button" :disabled="index === queue.length - 1 || busy || offline" :aria-label="`Move #${item.driver.carNumber} down`" @click="move(item, 1)">Move down</button>
                  <template v-if="outOfGroup(item) && runningGroup">
                    <button class="btn" type="button" :disabled="busy || offline" data-testid="move-to-running-group" @click="closeMenu($event); moveToRunningGroup(item)">Move #{{ item.driver.carNumber }} to {{ runningGroup.name }}</button>
                    <button class="btn" type="button" data-testid="ignore-group" @click="closeMenu($event); ignoreGroup(item)">Ignore wrong run group</button>
                  </template>
                  <button class="btn btn-danger" type="button" :disabled="busy || offline" :aria-label="`Take #${item.driver.carNumber} out of the queue`" @click="unqueue(item)">Take out of queue</button>
                </div>
                </details>
              </span>
            </li>
          </ol>
          <p v-if="queue.length === 0" class="muted empty">No cars queued.</p>
          <div class="add">
            <h3 class="visually-hidden">Add driver to queue</h3>
            <div class="add-row">
              <SearchField v-model="addText" label="Add driver to queue" :placeholder="`Add car: number, name or class (${keyOf('add')})`" data-testid="tk-add" />
              <button class="btn" type="button" :disabled="busy || offline" @click="addToQueue(null)">
                <UserRoundPlus :size="18" aria-hidden="true" /> Unknown car
              </button>
            </div>
            <ul v-if="addMatches.length" class="matches" data-testid="tk-add-matches">
              <li v-for="p in addMatches" :key="p.id">
                <button class="match" type="button" :disabled="busy || offline" @click="addToQueue(p)">
                  <span class="stripe" :style="{ background: groupOf(p.runGroupId)?.color ?? 'transparent' }" aria-hidden="true" />
                  <strong class="num">{{ p.carNumber }}</strong>
                  <span class="who">
                    <span class="name">{{ p.firstName }} {{ p.lastName }}</span>
                    <span class="meta">{{ p.className }}<template v-if="entryCarText(p)"> · {{ entryCarText(p) }}</template> · {{ counted.get(p.id) ?? 0 }} counted</span>
                  </span>
                </button>
              </li>
            </ul>
            <ul v-else class="matches" data-testid="tk-add-matches" />
          </div>
        </section>

        <section class="panel tk-runs-panel" aria-labelledby="runs-title">
          <header class="panel-head">
            <h2 id="runs-title">{{ showAll ? 'All runs' : 'Recent runs' }} <span class="count">{{ runs.length }}</span></h2>
            <button v-if="!showAll && runs.length > 0" class="btn btn-small" type="button" :disabled="loadingAll" @click="loadAllRuns">{{ loadingAll ? 'Loading…' : 'Show all runs' }}</button>
          </header>
          <div class="table-wrap">
            <table class="runs" data-testid="tk-runs">
              <thead>
                <tr>
                  <th scope="col" class="col-run">Run</th>
                  <th scope="col">Driver</th>
                  <th scope="col" class="right col-raw">Raw</th>
                  <th scope="col" class="center">Cones</th>
                  <th scope="col" class="right">Total</th>
                  <th scope="col" class="center col-result">Result</th>
                  <th scope="col"><span class="visually-hidden">Options</span></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(r, index) in shownRuns" :key="r.id" :data-run="r.runNumber" :class="{ latest: index === 0 }">
                  <td class="col-run muted">{{ r.runNumber }}</td>
                  <td class="driver">
                    <strong class="car">#{{ driverOf(r.participantId)?.carNumber ?? '?' }}</strong>
                    <span class="driver-name">{{ nameOf(r.participantId) }}</span>
                    <span class="meta">{{ driverOf(r.participantId)?.className }}</span>
                  </td>
                  <td class="right col-raw time">{{ r.rawMs > 0 ? formatMs(r.rawMs) : '—' }}</td>
                  <td class="center">
                    <span class="stepper">
                      <button class="step" type="button" :disabled="busy || offline || r.cones === 0" :aria-label="`One cone less on run ${r.runNumber}`" @click="applyFix(r, 'coneDown')">−</button>
                      <strong class="cones-n" :class="{ zero: r.cones === 0 }">{{ r.cones }}</strong>
                      <button class="step" type="button" :disabled="busy || offline" :aria-label="`One cone more on run ${r.runNumber}`" @click="applyFix(r, 'coneUp')">+</button>
                    </span>
                  </td>
                  <td class="right total">
                    <!-- The total opens the edit: it is the one time every width shows. -->
                    <button class="time-btn" type="button" :disabled="offline" :aria-label="`Edit run ${r.runNumber}`" @click="openEdit(r)">
                      <span v-if="r.penalty" class="pill" :class="`pill-${r.penalty}`">{{ PENALTY_LABELS[r.penalty] }}</span>
                      <template v-else>{{ totalText(r) }}</template>
                    </button>
                  </td>
                  <td class="col-result">
                    <!-- One tap each, with Undo in the toast; pressed again takes it back off. -->
                    <span class="result-toggles">
                      <button class="chip chip-rerun" :class="{ on: r.penalty === 'rerun' }" type="button" :aria-pressed="r.penalty === 'rerun'" :disabled="busy || offline" :aria-label="`Rerun for run ${r.runNumber}`" @click="applyFix(r, 'rerun')">Rerun</button>
                      <button class="chip chip-dnf" :class="{ on: r.penalty === 'dnf' }" type="button" :aria-pressed="r.penalty === 'dnf'" :disabled="busy || offline" :aria-label="`DNF for run ${r.runNumber}`" @click="applyFix(r, 'dnf')">DNF</button>
                    </span>
                  </td>
                  <td>
                    <button class="icon-btn" type="button" :disabled="offline" :aria-label="`Options for run ${r.runNumber}`" @click="openOptions(r)">
                      <Ellipsis :size="18" aria-hidden="true" />
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
            <p v-if="runs.length === 0" class="muted empty">No finished runs yet.</p>
          </div>
        </section>

        <section class="last-card" aria-labelledby="last-title" data-testid="tk-last">
          <h2 id="last-title" class="label">Last finish<template v-if="lastRun"> · run {{ lastRun.runNumber }}</template></h2>
          <template v-if="lastRun">
            <p class="last-who">
              <strong class="num">#{{ driverOf(lastRun.participantId)?.carNumber ?? '?' }}</strong>
              <span class="name">{{ nameOf(lastRun.participantId) }}</span>
              <span class="meta">{{ driverOf(lastRun.participantId)?.className }}</span>
            </p>
            <p class="last-time">
              <span v-if="lastRun.penalty" class="pill pill-big" :class="`pill-${lastRun.penalty}`">{{ PENALTY_LABELS[lastRun.penalty] }}</span>
              <template v-else>{{ totalText(lastRun) }}</template>
            </p>
            <p class="last-detail">
              Raw {{ lastRun.rawMs > 0 ? formatMs(lastRun.rawMs) : '—' }} · {{ lastRun.cones === 1 ? '1 cone' : `${lastRun.cones} cones` }}
            </p>
            <div class="last-actions">
              <button class="btn" type="button" :disabled="busy || offline" @click="applyFix(lastRun, 'coneUp')">+1 cone <kbd>{{ keyOf('coneUp') }}</kbd></button>
              <button class="btn" type="button" :disabled="busy || offline || lastRun.cones === 0" @click="applyFix(lastRun, 'coneDown')">−1 cone <kbd>{{ keyOf('coneDown') }}</kbd></button>
              <button class="btn" :class="{ active: lastRun.penalty === 'dnf' }" type="button" :aria-pressed="lastRun.penalty === 'dnf'" :disabled="busy || offline" @click="applyFix(lastRun, 'dnf')">DNF <kbd>{{ keyOf('dnf') }}</kbd></button>
              <button class="btn" :class="{ active: lastRun.penalty === 'rerun' }" type="button" :aria-pressed="lastRun.penalty === 'rerun'" :disabled="busy || offline" @click="applyFix(lastRun, 'rerun')">Rerun <kbd>{{ keyOf('rerun') }}</kbd></button>
              <button class="btn last-edit" type="button" :disabled="offline" @click="openEdit(lastRun)">Edit <kbd>{{ keyOf('edit') }}</kbd></button>
            </div>
          </template>
          <p v-else class="muted">No finishes yet.</p>
        </section>

        <section class="panel tk-fix-panel" aria-labelledby="fix-title">
          <h2 id="fix-title" class="label">Fix the course</h2>
          <div class="fix-actions">
            <button v-for="a in COURSE_ACTIONS" :key="a.key" class="btn" type="button" :disabled="busy || offline" @click="courseAction(a)">
              {{ a.label }}
            </button>
          </div>
        </section>
      </div>

      <footer v-if="shortcuts.enabled" class="tk-keys">
        <span class="visually-hidden">Keyboard shortcuts:</span>
        <span v-for="h in keyHints" :key="h.id"><kbd>{{ h.key }}</kbd> {{ h.short }}</span>
      </footer>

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

      <AppDialog v-model:open="optionsOpen" class="options-dialog" :title="chosen ? runTitle(chosen) : 'Run'">
        <div v-if="chosen" class="options" data-testid="tk-run-options">
          <p class="muted options-facts">{{ chosenFacts }}</p>
          <dl class="run-summary">
            <div>
              <dt>Raw</dt>
              <dd>{{ chosen.rawMs > 0 ? formatMs(chosen.rawMs) : '—' }}</dd>
            </div>
            <div>
              <dt>Cones</dt>
              <dd>{{ chosen.cones }}<span v-if="chosen.cones > 0 && conePenaltyMs > 0" class="muted plus"> +{{ formatMs(chosen.cones * conePenaltyMs) }}</span></dd>
            </div>
            <div>
              <dt>Total</dt>
              <dd class="strong" :class="{ struck: chosen.penalty }">{{ totalText(chosen) }}</dd>
            </div>
          </dl>

          <fieldset class="result-pick">
            <legend>Result</legend>
            <div class="segmented">
              <button v-for="(label, key) in PENALTY_LABELS" :key="key" class="seg" :class="[`seg-${key || 'none'}`, { on: chosen.penalty === key }]" type="button" :aria-pressed="chosen.penalty === key" :disabled="busy || offline" @click="setResult(chosen, key)">{{ label }}</button>
            </div>
          </fieldset>

          <section class="option-group" aria-labelledby="opt-time">
            <h3 id="opt-time" class="label">Fix the time</h3>
            <div class="option-grid">
              <button class="btn option" type="button" @click="editChosen">
                <strong>Edit run</strong>
                <span>Time, cones or result</span>
              </button>
              <button class="btn option" type="button" @click="openMoveUp">
                <strong>Timer missed a time</strong>
                <span>Type the real time, later times move up</span>
              </button>
            </div>
          </section>

          <section class="option-group" aria-labelledby="opt-driver">
            <h3 id="opt-driver" class="label">Wrong car</h3>
            <div class="option-grid">
              <button class="btn option" type="button" @click="openSwap">
                <strong>Swap driver</strong>
                <span>Give this run to another driver</span>
              </button>
              <button class="btn option" type="button" @click="removeKeepTimes">
                <strong>Car queued by mistake</strong>
                <span>Remove the driver, later times move down</span>
              </button>
            </div>
          </section>

          <div class="options-foot">
            <button class="btn btn-danger-quiet" type="button" @click="deleteForGood">
              <Trash2 :size="16" aria-hidden="true" /> Delete run
            </button>
            <button class="btn" type="button" @click="optionsOpen = false">Close</button>
          </div>
        </div>
      </AppDialog>

      <AppDialog v-model:open="swapOpen" title="Who really drove this run?">
        <div class="stack">
          <SearchField v-model="swapText" label="Find a driver" placeholder="Car number or name" />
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

      <AppDialog v-model:open="keysOpen" title="Keyboard shortcuts">
        <div class="stack" data-testid="tk-keys-dialog">
          <p class="muted small">
            Keep the shortcuts on the side of the keyboard away from the mouse. Saved on this
            computer only.
          </p>
          <label class="check"><input v-model="keysDraft.enabled" type="checkbox" data-testid="tk-keys-on" /> Use keyboard shortcuts</label>
          <fieldset class="presets" :disabled="!keysDraft.enabled">
            <legend>Keys</legend>
            <label class="check"><input type="radio" name="tk-preset" :checked="keysDraft.preset === 'left'" @change="usePreset('left')" /> Left hand (mouse on the right)</label>
            <label class="check"><input type="radio" name="tk-preset" :checked="keysDraft.preset === 'right'" @change="usePreset('right')" /> Right hand (mouse on the left)</label>
            <label class="check"><input type="radio" name="tk-preset" :checked="keysDraft.preset === 'custom'" disabled /> Custom (change any key below)</label>
          </fieldset>
          <table class="key-table">
            <tbody>
              <tr v-for="a in SHORTCUT_ACTIONS" :key="a.id">
                <td>{{ a.label }}</td>
                <td class="right">
                  <button
                    class="btn key-btn"
                    :class="{ capturing: capturing === a.id, clash: draftClashes.includes(keysDraft.keys[a.id]) }"
                    type="button"
                    :aria-label="`Key for ${a.label}: ${keyLabel(keysDraft.keys[a.id])}. Press to change`"
                    @click="capturing = a.id"
                  >{{ capturing === a.id ? 'Press a key…' : keyLabel(keysDraft.keys[a.id]) }}</button>
                </td>
              </tr>
            </tbody>
          </table>
          <p v-if="draftClashes.length" class="alert" role="alert">
            {{ draftClashes.map(keyLabel).join(', ') }} is used for more than one action. Pick another key.
          </p>
          <div class="form-actions">
            <button class="btn" type="button" @click="keysOpen = false">Cancel</button>
            <button class="btn btn-primary" type="button" :disabled="draftClashes.length > 0" @click="saveKeys">Save</button>
          </div>
        </div>
      </AppDialog>
    </template>
  </section>
</template>

<style scoped>
/* Layout: three columns on a laptop, a compact arrangement for half a laptop or a tablet, one
   column on a phone (UI redesign: phone < 40rem, compact < 75rem, wide from 75rem). From
   compact up the console fills the window and only the lists inside scroll. */
.keeper {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.tk-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
}
.tk-toolbar h1 {
  font-size: var(--font-size-4);
}
.tk-keys-btn {
  display: none;
}
.spacer {
  flex: 1;
}
.now {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  padding-inline-start: var(--space-3);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-pill);
  background: var(--color-surface);
  font-weight: 700;
}
.now .btn-quiet {
  border-radius: var(--radius-pill);
}
.dot {
  display: inline-block;
  flex: none;
  width: 0.75em;
  height: 0.75em;
  border: var(--border-width) solid var(--color-border);
  border-radius: 50%;
}
.on-course {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  font-weight: 600;
}
.btn-quiet {
  border-color: transparent;
  background: none;
  color: var(--color-text-muted);
}
.btn-quiet:hover {
  background: var(--color-surface-2);
  color: var(--color-text);
}
.btn-small {
  min-height: var(--space-6);
  padding: var(--space-1) var(--space-3);
  font-size: var(--font-size-1);
}
.hardware-badge {
  padding: var(--space-1) var(--space-2);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-pill);
  font-size: var(--font-size-1);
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
.help {
  position: relative;
}
.help summary {
  list-style: none;
  cursor: pointer;
}
.help p {
  position: absolute;
  z-index: 30;
  right: 0;
  width: min(28rem, 80vw);
  padding: var(--space-3);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-2);
  background: var(--color-surface);
  box-shadow: var(--shadow-2);
}

.tk-grid {
  display: grid;
  gap: var(--space-3);
  grid-template-columns: minmax(0, 1fr);
  grid-template-areas: 'last' 'queue' 'runs' 'fix';
}
.tk-queue-panel {
  grid-area: queue;
}
.tk-runs-panel {
  grid-area: runs;
}
.last-card {
  grid-area: last;
}
.tk-fix-panel {
  grid-area: fix;
}

.panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-3);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-3);
  background: var(--color-surface);
}
.panel-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}
.panel h2,
.label {
  margin: 0;
  font-size: var(--font-size-0);
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--color-text-muted);
}
.count {
  margin-inline-start: var(--space-1);
  color: var(--color-text);
}
.hint {
  font-size: var(--font-size-0);
  color: var(--color-text-muted);
}
.empty {
  padding: var(--space-2);
}

/* A run group change the Time Keeper may have missed. */
.group-switch {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2);
  border-radius: var(--radius-3);
  background: var(--color-warn-soft);
}
.group-switch .dot {
  width: var(--space-3);
  height: var(--space-3);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-pill);
}
.group-switch-text {
  flex: 1 1 12rem;
}
.group-switch-actions {
  display: flex;
  gap: var(--space-1);
}

/* Queue */
.queue-list,
.matches {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
  align-content: start;
}
.q-row {
  flex: none;
  flex-wrap: wrap;
}
.q-row .who {
  flex: 1 1 7rem;
}
.q-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--space-1);
  margin-inline-start: auto;
}
.q-row,
.match {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  min-height: var(--tap-target);
  padding: var(--space-1) var(--space-2);
  border: var(--border-width) solid transparent;
  border-radius: var(--radius-2);
  background: var(--color-surface-2);
}
.q-row.next {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}
.q-row.dragging {
  opacity: 0.5;
}
.q-row.drop-here {
  box-shadow: 0 calc(-1 * var(--focus-width)) 0 var(--color-accent);
}
.grip {
  display: inline-flex;
  flex: none;
  align-self: stretch;
  align-items: center;
  color: var(--color-text-muted);
  cursor: grab;
  touch-action: none;
}
.grip.disabled {
  opacity: 0.3;
  cursor: default;
  pointer-events: none;
}
.stripe {
  flex: none;
  align-self: stretch;
  width: var(--space-1);
  border-radius: var(--radius-1);
}
.num {
  flex: none;
  min-width: 3ch;
  font-size: var(--font-size-3);
  font-variant-numeric: tabular-nums;
}
.who {
  display: grid;
  flex: 1;
  min-width: 0;
  line-height: 1.25;
}
.name {
  overflow: hidden;
  font-weight: 600;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.meta {
  overflow: hidden;
  font-size: var(--font-size-0);
  color: var(--color-text-muted);
  white-space: nowrap;
  text-overflow: ellipsis;
}
.row-menu {
  position: relative;
}
.row-menu summary {
  list-style: none;
  cursor: pointer;
}
.row-menu summary::-webkit-details-marker {
  display: none;
}
.row-menu-list {
  position: absolute;
  z-index: 20;
  right: 0;
  display: grid;
  gap: var(--space-1);
  min-width: 12rem;
  padding: var(--space-2);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-2);
  background: var(--color-surface);
  box-shadow: var(--shadow-2);
}
.row-menu-list .btn {
  justify-content: flex-start;
}
.add {
  display: grid;
  gap: var(--space-2);
}
.add-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.add-row > :first-child {
  flex: 1 1 12rem;
  min-width: 0;
}
.add-row :deep(input) {
  width: 100%;
  min-width: 0;
}
.match {
  width: 100%;
  color: var(--color-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.matches {
  max-height: 40vh;
  overflow-y: auto;
}

/* Runs */
.tk-runs-panel {
  container-type: inline-size;
}
.table-wrap {
  overflow: auto;
}
.runs {
  width: 100%;
  border-collapse: collapse;
}
.runs th {
  position: sticky;
  top: 0;
  z-index: 1;
  padding: var(--space-1) var(--space-2);
  background: var(--color-surface);
  border-bottom: var(--border-width) solid var(--color-border);
  font-size: var(--font-size-0);
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--color-text-muted);
  text-align: left;
}
.runs td {
  padding: var(--space-1) var(--space-2);
  border-bottom: var(--border-width) solid var(--color-border-subtle);
  white-space: nowrap;
}
.runs tr.latest td {
  background: var(--color-accent-soft);
}
.right {
  text-align: right;
}
.runs th.right {
  text-align: right;
}
.center,
.runs th.center {
  text-align: center;
}
.driver {
  max-width: 1px;
  width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}
.driver .car {
  margin-inline-end: var(--space-2);
  font-variant-numeric: tabular-nums;
}
.driver .meta {
  margin-inline-start: var(--space-2);
}
.time {
  font-variant-numeric: tabular-nums;
  color: var(--color-text-muted);
}
.time-btn {
  padding: var(--space-1);
  font-weight: inherit;
  border: 0;
  border-radius: var(--radius-1);
  background: none;
  color: var(--color-text);
  font-variant-numeric: tabular-nums;
  text-decoration: underline dotted;
  cursor: pointer;
}
.time-btn:hover {
  background: var(--color-surface-2);
}
.total {
  font-variant-numeric: tabular-nums;
  font-weight: 700;
}
.stepper {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
}
.step {
  width: var(--space-6);
  height: var(--space-6);
  padding: 0;
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  background: var(--color-surface-2);
  font-weight: 700;
}
.step:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.cones-n {
  min-width: 2ch;
  font-variant-numeric: tabular-nums;
  color: var(--color-warn);
}
.cones-n.zero {
  color: var(--color-text-muted);
  font-weight: 400;
}
.pill {
  display: inline-block;
  padding: 0 var(--space-2);
  border-radius: var(--radius-pill);
  font-family: var(--font-sans);
  font-size: var(--font-size-1);
  font-weight: 700;
}
.pill-dnf,
.pill-off {
  background: var(--color-danger-soft);
  color: var(--color-danger);
}
.pill-rerun {
  background: var(--color-warn-soft);
  color: var(--color-warn);
}
/* Rerun and DNF on each run, at the right: small, so the cone buttons keep their room. */
.result-toggles {
  display: inline-flex;
  gap: var(--space-1);
}
.chip {
  min-width: 3.5em;
  height: var(--space-6);
  padding: 0 var(--space-2);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--color-text-muted);
  font-size: var(--font-size-0);
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  cursor: pointer;
}
.chip:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.chip:hover:not(:disabled) {
  background: var(--color-surface-2);
  color: var(--color-text);
}
.chip-dnf.on {
  border-color: var(--color-danger);
  background: var(--color-danger-soft);
  color: var(--color-danger);
}
.chip-rerun.on {
  border-color: var(--color-warn);
  background: var(--color-warn-soft);
  color: var(--color-warn);
}
/* Narrow: the raw time stays on the last-finish card and in the run's options (Edit time). */
@container (max-width: 30rem) {
  .col-run,
  .col-raw,
  .driver .meta {
    display: none;
  }
  /* Tighter cells, and the name under the car number, so the number is never cut off. */
  .runs th,
  .runs td {
    padding-inline: var(--space-1);
  }
  .driver .driver-name {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: var(--font-size-1);
    color: var(--color-text-muted);
  }
}
/* A phone: the result moves into the run's options (and the last-finish card) so the driver
   keeps room for a name. */
@container (max-width: 24rem) {
  .col-result {
    display: none;
  }
}
@media (pointer: coarse) {
  .step {
    width: var(--tap-target);
    height: var(--tap-target);
  }
  .chip {
    height: var(--tap-target);
  }
}

/* Last finish */
.last-card {
  display: grid;
  gap: var(--space-2);
  align-content: start;
  padding: var(--space-4);
  border: calc(var(--border-width) * 2) solid var(--color-accent);
  border-radius: var(--radius-3);
  background: var(--color-surface);
}
.last-card p {
  margin: 0;
}
.last-who {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-2);
}
.last-who .name {
  font-size: var(--font-size-3);
}
.last-time {
  font-size: var(--font-size-6);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}
.pill-big {
  padding: var(--space-1) var(--space-3);
  font-size: var(--font-size-5);
}
.last-detail {
  color: var(--color-text-muted);
}
.last-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2);
}
.last-actions .btn.active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}
.last-edit {
  grid-column: 1 / -1;
}
kbd.on-primary {
  border-color: currentColor;
  color: inherit;
}
kbd {
  padding: 0 var(--space-1);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  font-family: var(--font-mono);
  font-size: var(--font-size-0);
  font-weight: 400;
  color: var(--color-text-muted);
}

/* Fix the course */
.fix-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2);
}

/* Shortcut strip: only where there is a keyboard and room for it. */
.tk-keys {
  display: none;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-4);
  font-size: var(--font-size-0);
  color: var(--color-text-muted);
}

/* Dialogs */
.field {
  display: grid;
  gap: var(--space-1);
}
.time-input {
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
.penalty,
.presets {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-3);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
}
/* Run options: what the run is, its result, then the fixes in two groups at even widths. The
   delete sits apart at the bottom, and still asks first. */
.app-dialog.options-dialog {
  width: min(36rem, calc(100vw - 2 * var(--space-4)));
}
.options {
  display: grid;
  gap: var(--space-4);
  margin-top: var(--space-1);
}
.options-facts {
  margin-top: calc(var(--space-3) * -1);
}
.run-summary {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin: 0;
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-2);
  background: var(--color-surface-2);
}
.run-summary > div {
  padding: var(--space-2) var(--space-3);
}
.run-summary > div + div {
  border-inline-start: var(--border-width) solid var(--color-border-subtle);
}
.run-summary dt {
  font-size: var(--font-size-0);
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--color-text-muted);
}
.run-summary dd {
  margin: 0;
  font-size: var(--font-size-4);
  font-variant-numeric: tabular-nums;
}
.run-summary .strong {
  font-weight: 700;
}
.run-summary .struck {
  color: var(--color-text-muted);
  text-decoration: line-through;
}
.run-summary .plus {
  font-size: var(--font-size-1);
}
.result-pick {
  margin: 0;
  padding: 0;
  border: 0;
}
.result-pick legend {
  margin-bottom: var(--space-2);
  padding: 0;
  font-size: var(--font-size-0);
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--color-text-muted);
}
.segmented {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-2);
  overflow: hidden;
}
.seg {
  min-height: var(--tap-target);
  padding: var(--space-1) var(--space-2);
  border: 0;
  background: var(--color-surface);
  color: var(--color-text);
  font-weight: 600;
  cursor: pointer;
}
.seg + .seg {
  border-inline-start: var(--border-width) solid var(--color-border);
}
.seg:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.seg:hover:not(:disabled) {
  background: var(--color-surface-2);
}
.seg.on {
  background: var(--color-accent-soft);
  box-shadow: inset 0 0 0 calc(var(--border-width) * 2) var(--color-accent);
  font-weight: 700;
}
.seg-dnf.on,
.seg-off.on {
  background: var(--color-danger-soft);
  box-shadow: inset 0 0 0 calc(var(--border-width) * 2) var(--color-danger);
  color: var(--color-danger);
}
.seg-rerun.on {
  background: var(--color-warn-soft);
  box-shadow: inset 0 0 0 calc(var(--border-width) * 2) var(--color-warn);
  color: var(--color-warn);
}
.option-group {
  display: grid;
  gap: var(--space-2);
}
.option-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2);
}
.btn.option {
  display: grid;
  justify-content: stretch;
  justify-items: start;
  align-content: start;
  gap: var(--space-1);
  height: 100%;
  padding: var(--space-2) var(--space-3);
  text-align: start;
  white-space: normal;
}
.btn.option span {
  font-size: var(--font-size-1);
  font-weight: 400;
  color: var(--color-text-muted);
}
.options-foot {
  display: flex;
  justify-content: space-between;
  gap: var(--space-2);
  padding-top: var(--space-3);
  border-top: var(--border-width) solid var(--color-border-subtle);
}
.btn-danger-quiet {
  border-color: var(--color-danger);
  background: transparent;
  color: var(--color-danger);
}
.btn-danger-quiet:hover:not(:disabled) {
  background: var(--color-danger-soft);
}
@media (max-width: 29.99rem) {
  .option-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .run-summary dd {
    font-size: var(--font-size-3);
  }
  .seg {
    font-size: var(--font-size-1);
    white-space: nowrap;
  }
}
.swap-list {
  max-height: 50vh;
  overflow-y: auto;
}
.list {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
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
.pick {
  cursor: pointer;
}
.small {
  font-size: var(--font-size-1);
}
.key-table {
  width: 100%;
  border-collapse: collapse;
}
.key-table td {
  padding: var(--space-1) 0;
  border-bottom: var(--border-width) solid var(--color-border-subtle);
}
.key-btn {
  min-width: 6rem;
  font-family: var(--font-mono);
}
.key-btn.capturing {
  border-color: var(--color-focus);
}
.key-btn.clash {
  border-color: var(--color-danger);
  color: var(--color-danger);
}

/* Keys only where there is a keyboard. */
@media (pointer: coarse), (max-width: 39.99rem) {
  .keeper kbd {
    display: none;
  }
}

/* Compact: half a laptop, a tablet. The last finish runs across the top as a bar. */
@media (min-width: 40rem) {
  .tk-keys-btn {
    display: inline-flex;
  }
  .keeper {
    flex: 1;
    min-height: 0;
  }
  .tk-grid {
    flex: 1;
    min-height: 0;
    grid-template-columns: minmax(15rem, 2fr) minmax(0, 3fr);
    grid-template-rows: auto minmax(0, 1fr) auto;
    grid-template-areas: 'last last' 'queue runs' 'fix runs';
  }
  .tk-queue-panel,
  .tk-runs-panel {
    min-height: 0;
  }
  .queue-list,
  .table-wrap {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
  .last-card {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2) var(--space-4);
    padding: var(--space-2) var(--space-3);
  }
  .last-time {
    font-size: var(--font-size-5);
  }
  .pill-big {
    font-size: var(--font-size-3);
  }
  .last-actions {
    display: flex;
    flex-wrap: wrap;
    margin-inline-start: auto;
  }
  .last-actions .btn {
    min-height: var(--space-6);
    padding: var(--space-1) var(--space-3);
  }
  .fix-actions .btn {
    min-height: var(--space-6);
    padding: var(--space-1) var(--space-2);
    font-size: var(--font-size-1);
  }
  .tk-fix-panel {
    padding: var(--space-2) var(--space-3);
  }
}

/* Wide: queue, runs, and the last finish with the course fixes, side by side. */
@media (min-width: 75rem) {
  .tk-grid {
    grid-template-columns: minmax(20rem, 24rem) minmax(0, 1fr) minmax(16rem, 20rem);
    grid-template-rows: minmax(0, 1fr) auto;
    grid-template-areas: 'queue runs last' 'queue runs fix';
  }
  .last-card {
    display: grid;
    align-self: start;
    padding: var(--space-4);
  }
  .last-time {
    font-size: var(--font-size-6);
  }
  .pill-big {
    font-size: var(--font-size-5);
  }
  .last-actions {
    display: grid;
    margin-inline-start: 0;
  }
  .last-actions .btn {
    min-height: var(--tap-target);
  }
  .tk-fix-panel {
    padding: var(--space-3);
  }
  .fix-actions .btn {
    min-height: var(--tap-target);
    font-size: var(--font-size-2);
  }
}
@media (max-width: 74.99rem) {
  .keys-label {
    display: none;
  }
  .tk-toolbar {
    gap: var(--space-2);
  }
  .tk-toolbar h1 {
    font-size: var(--font-size-3);
  }
}
@media (min-width: 75rem) and (pointer: fine) {
  .tk-keys {
    display: flex;
  }
}
</style>
