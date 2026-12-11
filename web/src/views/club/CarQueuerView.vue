<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Car Queuer (phase-04b P4B.4; replaces rm's carqueuer, carqueuer2 and carqueuer3): type a car
     number (or a name on the letter pad), tap the driver to queue them, and keep the live queue in
     order. One exact number match is queued at once, with Undo. New cars go to the insertion point:
     the start line, after any car, or last in line. A scanner reading the entry code on a car label
     (issue #157) types it and presses Enter: that driver is queued, or the screen says why not. -->
<script setup>
import {
  ChevronDown,
  ChevronUp,
  CircleHelp,
  Delete,
  Flag,
  GripVertical,
  Trash2,
  UserRoundPlus,
} from '@lucide/vue';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import * as eventsApi from '../../api/events.js';
import * as participantsApi from '../../api/participants.js';
import * as timingApi from '../../api/timing.js';
import {
  insertionAfterAdd,
  insertionOptions,
  keepInsertion,
  keyAction,
  matchesFor,
  moveInQueue,
  moveInsertion,
  moveToIndex,
  QUEUE_MESSAGES,
  textAfterAdd,
} from '../../carQueuer.js';
import EmptyState from '../../components/EmptyState.vue';
import OutOfGroupTag from '../../components/OutOfGroupTag.vue';
import RunningClock from '../../components/RunningClock.vue';
import { resolveEntryCode, SCAN_REFUSALS, scannedCode } from '../../entryCodes.js';
import { EVENTS, useConnectionStatus } from '../../realtime/socket.js';
import { joinStream } from '../../realtime/stream.js';
import { isOutOfGroup } from '../../runGroupCheck.js';
import { useClubsStore } from '../../stores/clubs.js';
import { useConfirmStore } from '../../stores/confirm.js';
import { useToastsStore } from '../../stores/toasts.js';
import { CHRONO_MESSAGES } from '../../timeKeeper.js';

/** @typedef {import('../../carQueuer.js').QueuerEntry} QueuerEntry */
/** @typedef {import('../../carQueuer.js').QueueItem} QueueItem */
/** @typedef {import('../../carQueuer.js').InsertAt} InsertAt */

const route = useRoute();
const clubs = useClubsStore();
const confirm = useConfirmStore();
const toasts = useToastsStore();
const { status } = useConnectionStatus();

const club = computed(() => clubs.byShort(String(route.params.clubShort)));
const loading = ref(true);
const error = ref('');
/** @type {import('vue').Ref<import('../../api/events.js').Event | null>} */
const event = ref(null);
/** @type {import('vue').Ref<QueuerEntry[]>} */
const entries = ref([]);
/** @type {import('vue').Ref<QueueItem[]>} */
const queue = ref([]);
/** Whether the queue stream has sent its snapshot since the page opened. */
const live = ref(false);

const text = ref('');
const letters = ref(false);
/** @type {import('vue').Ref<InsertAt>} */
const insertAt = ref(null);
const busy = ref(false);

/** Starts of the cars on course, oldest first: they are the front of the queue (chrono stream). */
const onCourse = ref(/** @type {{ at: number }[]} */ ([]));
/** Server clock minus this device's clock, for the running clocks. */
const clockOffset = ref(0);

/** @type {(() => void) | null} */
let leave = null;
/** @type {(() => void) | null} */
let leaveChrono = null;
let lastEntriesLoad = 0;
/** Whether a fresh driver list is on its way; auto-add waits for it. */
const refreshing = ref(false);
// Bumped on every load and on unmount, so a slow earlier load can't fill in another event or
// join a stream after the page has gone (as in useEventEntries).
let loadCount = 0;
/** Cars added here that the queue stream hasn't shown yet: run id → car number. */
const pending = ref(/** @type {Map<number, string>} */ (new Map()));
const pendingIds = computed(() => new Set(pending.value.keys()));
/** @type {ReturnType<typeof setInterval> | null} */
let eventTimer = null;
/** Session and run group change on the Time Keeper's screen; look again this often. */
const EVENT_REFRESH_MS = 30_000;
/** A driver list older than this is fetched again when a new search starts. */
const ENTRIES_FRESH_MS = 5_000;

const groupById = computed(() => new Map((event.value?.runGroups ?? []).map((g) => [g.id, g])));
const runningGroup = computed(() =>
  event.value?.currentRunGroupId == null ? null : groupById.value.get(event.value.currentRunGroupId),
);
/** Whether what's typed is an entry code coming in from a scanner (shown until its Enter). */
const scanning = computed(() => scannedCode(text.value) !== null);
const found = computed(() =>
  scanning.value
    ? { mode: /** @type {const} */ ('name'), matches: [], autoAdd: null }
    : matchesFor(entries.value, queue.value, text.value),
);
/** A short flash of the entry card after a scan: queued, or refused. */
const scanFlash = ref(/** @type {'' | 'ok' | 'bad'} */ (''));
/** @type {ReturnType<typeof setTimeout> | null} */
let flashTimer = null;
const currentInsert = computed(() =>
  keepInsertion(queue.value, insertAt.value, pendingIds.value),
);
const insertLabel = computed(() => {
  const at = currentInsert.value;
  const car = at === null ? undefined : pending.value.get(at);
  if (car !== undefined && !queue.value.some((q) => q.id === at)) return `After #${car}`;
  return insertionOptions(queue.value).find((o) => o.at === at)?.label ?? 'Last in line';
});
/** The queue row the insertion marker sits under (0 = above the first car, -1 = at the end). */
const markerAfter = computed(() => (currentInsert.value === null ? -1 : currentInsert.value));

/** @param {number | null} id */
const groupOf = (id) => (id == null ? undefined : groupById.value.get(id));
/**
 * A driver's run group when it isn't the one on course (a forgotten run group change, or a
 * driver in the wrong line); otherwise undefined.
 * @param {number | null} id
 */
const outOfGroupOf = (id) =>
  isOutOfGroup(id, event.value?.currentRunGroupId) ? groupOf(id) : undefined;
/** @param {QueuerEntry} e */
const carOf = (e) => [e.carColor, e.carMake, e.carModel].filter(Boolean).join(' ');

async function loadEntries() {
  const current = event.value;
  if (!current) return;
  const mine = loadCount;
  lastEntriesLoad = Date.now();
  refreshing.value = true;
  try {
    const { items } = await participantsApi.listParticipants(current.id);
    if (mine === loadCount && event.value?.id === current.id) entries.value = items;
  } catch (err) {
    toasts.error(err);
  } finally {
    if (mine === loadCount) refreshing.value = false;
  }
}

async function load() {
  const mine = ++loadCount;
  leave?.();
  leave = null;
  leaveChrono?.();
  leaveChrono = null;
  onCourse.value = [];
  loading.value = true;
  error.value = '';
  event.value = null;
  entries.value = [];
  queue.value = [];
  live.value = false;
  text.value = '';
  insertAt.value = null;
  pending.value = new Map();
  try {
    await clubs.load();
    const { event: got } = await eventsApi.getEvent(Number(route.params.id));
    if (mine !== loadCount || got.clubId !== club.value?.id) return;
    event.value = got;
    await loadEntries();
    if (mine !== loadCount) return;
    leave = joinStream(got.id, 'queue', EVENTS.QUEUE_INIT, QUEUE_MESSAGES, {
      onInit(snapshot) {
        setQueue(snapshot.items);
        live.value = true;
        // A snapshot follows every (re)join, so it is also when session and run group are re-read.
        refreshEvent();
      },
      onMessage(_name, message) {
        setQueue(message.items);
      },
      onError(code) {
        error.value =
          code === 'forbidden' ? 'You can’t see this event’s queue.' : 'The live queue stopped.';
      },
    });
    leaveChrono = joinStream(got.id, 'chrono', EVENTS.CHRONO_STATE, CHRONO_MESSAGES, {
      onInit(s) {
        onCourse.value = s.onCourse;
        if (typeof s.serverTime === 'number') clockOffset.value = s.serverTime - Date.now();
      },
      onMessage(_name, m) {
        onCourse.value = m.onCourse;
        if (typeof m.serverTime === 'number') clockOffset.value = m.serverTime - Date.now();
      },
      // The queue still works without the clocks.
      onError() {},
    });
  } catch (err) {
    if (mine === loadCount) error.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (mine === loadCount) loading.value = false;
  }
}

async function refreshEvent() {
  const current = event.value;
  if (!current) return;
  const mine = loadCount;
  try {
    const { event: got } = await eventsApi.getEvent(current.id);
    if (mine === loadCount && event.value?.id === got.id) event.value = got;
  } catch {
    // The page keeps the event it has; the next snapshot tries again.
  }
}

/** @param {QueueItem[]} items */
function setQueue(items) {
  queue.value = items;
  const shown = new Set(items.map((q) => q.id));
  if ([...pending.value.keys()].some((id) => shown.has(id))) {
    pending.value = new Map([...pending.value].filter(([id]) => !shown.has(id)));
  }
  insertAt.value = keepInsertion(items, insertAt.value, pendingIds.value);
  // A car queued as "unknown" elsewhere, or a driver registered since the page loaded.
  const known = new Set(entries.value.map((e) => e.id));
  if (items.some((q) => !known.has(q.participantId))) loadEntries();
}

onMounted(() => {
  load();
  window.addEventListener('keydown', onKey);
  eventTimer = setInterval(refreshEvent, EVENT_REFRESH_MS);
});
onBeforeUnmount(() => {
  loadCount++;
  leave?.();
  leave = null;
  leaveChrono?.();
  leaveChrono = null;
  window.removeEventListener('keydown', onKey);
  if (eventTimer) clearInterval(eventTimer);
  if (flashTimer) clearTimeout(flashTimer);
});
watch(() => route.params.id, load);

// A number nobody has may be a driver registered after the page loaded: look again, at most
// every few seconds.
watch(
  () => [text.value, found.value.matches.length],
  () => {
    if (
      found.value.mode === 'number' &&
      text.value.trim() &&
      found.value.matches.length === 0 &&
      Date.now() - lastEntriesLoad > 3000
    ) {
      loadEntries();
    }
  },
);

// Each new search starts from a fresh driver list, so a number registration just gave to someone
// else (or a new driver) isn't matched from an old copy.
watch(
  () => text.value.trim() !== '',
  (typing) => {
    if (typing && Date.now() - lastEntriesLoad > ENTRIES_FRESH_MS) loadEntries();
  },
);

// One exact number match is queued at once (rm's carqueuer3), with Undo in the toast. It waits for
// a driver list that is being fetched again, and for an add already on its way.
watch(
  () => [found.value.autoAdd, busy.value, refreshing.value],
  () => {
    const match = found.value.autoAdd;
    if (match && !busy.value && !refreshing.value) add(match);
  },
);

/**
 * @param {QueuerEntry | null} entry `null` queues an unknown car.
 * @param {{ scanned?: boolean }} [options] A scan has already taken its text off the screen, so
 *   what is there now (the next scan coming in) stays.
 */
async function add(entry, { scanned = false } = {}) {
  const current = event.value;
  if (!current || busy.value) return;
  busy.value = true;
  const at = keepInsertion(queue.value, insertAt.value, pendingIds.value);
  const where = at === null ? {} : { afterRunId: at };
  const submitted = entry && !scanned ? text.value : '';
  try {
    const result = await timingApi.queueAdd(
      current.id,
      entry ? { participantId: entry.id, ...where } : { unknown: true, ...where },
    );
    // The next car may already be half typed; keep it.
    text.value = textAfterAdd(text.value, submitted);
    if (!queue.value.some((q) => q.id === result.runId)) {
      pending.value = new Map(pending.value).set(result.runId, entry ? entry.carNumber : '?');
    }
    insertAt.value = insertionAfterAdd(at, result.runId);
    const label = entry ? `#${entry.carNumber} ${entry.firstName} ${entry.lastName}` : 'Unknown car';
    // Queued all the same (the line keeps moving); the Time Keeper decides what it means.
    const other = entry && outOfGroupOf(entry.runGroupId);
    const note = other ? `. ${other.name} group, but ${runningGroup.value?.name} is running` : '';
    toasts.push(`${label} queued${note}`, {
      kind: 'success',
      timeoutMs: 6000,
      action: { label: 'Undo', run: () => undo(result.runId) },
    });
  } catch (err) {
    toasts.error(err);
  } finally {
    busy.value = false;
  }
}

/** @param {number} runId */
async function undo(runId) {
  try {
    await timingApi.queueRemove(runId);
  } catch (err) {
    toasts.error(err);
  }
}

/** @param {QueueItem} item */
async function remove(item) {
  const ok = await confirm.ask({
    title: `Take #${item.driver.carNumber} out of the queue?`,
    message: `${item.driver.firstName} ${item.driver.lastName} can be queued again later.`,
    confirmLabel: 'Remove',
    danger: true,
  });
  if (!ok) return;
  try {
    await timingApi.queueRemove(item.id);
  } catch (err) {
    toasts.error(err);
  }
}

/** @param {QueueItem} item @param {-1 | 1} delta */
async function move(item, delta) {
  const current = event.value;
  const seen = queue.value.map((q) => q.id);
  const order = moveInQueue(queue.value, item.id, delta);
  if (!current || !order) return;
  try {
    await timingApi.queueOrder(current.id, order, seen);
  } catch (err) {
    toasts.error(err);
  }
}

// --- Drag and drop in the queue (UI redesign, step 5) ---------------------------------------

/**
 * The car being dragged by its grip, and where it would land. Pointer events, so a finger on a
 * phone or tablet works as well as a mouse; the up and down buttons stay for keyboards.
 * @type {import('vue').Ref<{ id: number, over: number } | null>}
 */
const drag = ref(null);
/** The queue order when the drag started: sent as the order seen, so a stale move is refused. */
let dragSeen = /** @type {number[]} */ ([]);
// A finish or another queuer changing the queue mid-drag would make the drop index point at a
// different car: drop the drag instead.
watch(
  () => queue.value.map((q) => q.id).join(','),
  () => {
    drag.value = null;
  },
);
/** @param {PointerEvent} e @param {QueueItem} item @param {number} index */
function dragStart(e, item, index) {
  if (e.button > 0) return;
  e.preventDefault();
  /** @type {HTMLElement} */ (e.currentTarget).setPointerCapture?.(e.pointerId);
  dragSeen = queue.value.map((q) => q.id);
  drag.value = { id: item.id, over: index };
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
  if (!order) return;
  try {
    await timingApi.queueOrder(current.id, order, dragSeen);
  } catch (err) {
    toasts.error(err);
  }
}
function dragCancel() {
  drag.value = null;
}

/** @param {string} char */
function type(char) {
  if (text.value.length < 30) text.value += char;
}
const backspace = () => {
  text.value = text.value.slice(0, -1);
};
/** Enter: queue the best match, like tapping the first card. */
function addFirst() {
  const first = found.value.matches[0];
  if (first) add(first);
}
/** @param {'ok' | 'bad'} kind */
function flash(kind) {
  scanFlash.value = kind;
  if (flashTimer) clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    scanFlash.value = '';
  }, 700);
}

/**
 * Enter after a scanned entry code: queue that driver, or say why not. A driver missing from the
 * list may have registered since it loaded, so the list is fetched again before refusing.
 */
async function scan() {
  const current = event.value;
  if (!current) return;
  const typed = text.value;
  // The scan is used up at once, before any wait: the next scan may start coming in meanwhile.
  text.value = '';
  letters.value = false;
  // Asked of the server, not this page's driver list, which can be a few seconds old.
  /** @type {Awaited<ReturnType<typeof resolveEntryCode<QueuerEntry>>>} */
  let result;
  try {
    result = await resolveEntryCode(current.id, typed, participantsApi.lookupEntryCode);
  } catch (err) {
    flash('bad');
    toasts.error(err);
    return;
  }
  if (!result) return;
  if (result.kind !== 'found') {
    flash('bad');
    toasts.push(SCAN_REFUSALS[result.kind], {
      kind: 'error',
      timeoutMs: 6000,
      ...(result.kind === 'not-registered'
        ? { action: { label: 'Queue unknown car', run: () => add(null) } }
        : {}),
    });
    return;
  }
  const entry = result.entry;
  const name = `#${entry.carNumber} ${entry.firstName} ${entry.lastName}`;
  const index = queue.value.findIndex((q) => q.participantId === entry.id);
  if (index >= 0 || result.queuedRunId != null) {
    flash('bad');
    toasts.push(`${name} is ${index >= 0 && index < onCourse.value.length ? 'on course' : 'already queued'}`);
    return;
  }
  if (busy.value) {
    flash('bad');
    toasts.push(`Still queuing the last car. Scan #${entry.carNumber} again`, { kind: 'error', timeoutMs: 6000 });
    return;
  }
  flash('ok');
  await add(entry, { scanned: true });
}

/** @param {-1 | 1} delta */
function moveInsert(delta) {
  insertAt.value = moveInsertion(queue.value, currentInsert.value, delta);
}

/** @param {KeyboardEvent} e */
function onKey(e) {
  // Leave typing in fields and open dialogs (remove confirmation) alone.
  const target = /** @type {HTMLElement | null} */ (e.target);
  if (target?.closest('input, textarea, select, dialog, [role="dialog"]')) return;
  // Space and Enter on a focused button, link or the help toggle press it, as usual.
  // But a scanner's Enter ends its code even when a button (Unknown car) still has the focus.
  const scanEnter = e.key === 'Enter' && scanning.value;
  if ((e.key === ' ' || e.key === 'Enter') && !scanEnter && target?.closest('button, a, summary')) {
    return;
  }
  const action = keyAction(e);
  if (!action) return;
  e.preventDefault();
  if (action.type === 'type') {
    if (/\p{L}/u.test(action.char) && !text.value) letters.value = true;
    if (/\d/.test(action.char) && !text.value) letters.value = false;
    type(action.char);
  } else if (action.type === 'backspace') backspace();
  else if (action.type === 'clear') text.value = '';
  else if (action.type === 'add') {
    if (scanning.value) scan();
    else addFirst();
  }
  else moveInsert(action.type === 'up' ? -1 : 1);
}

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
</script>

<template>
  <section class="queuer console-fill">
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <div class="cq-toolbar">
        <h1>Car Queuer</h1>
        <p class="now" data-testid="queuer-now">
          Session {{ event.currentSession }}<template v-if="runningGroup">
            · <span class="dot" :style="{ background: runningGroup.color }" aria-hidden="true" />{{ runningGroup.name }}
          </template>
        </p>
        <span class="on-course" data-testid="cq-on-course"><Flag :size="16" aria-hidden="true" /> {{ onCourse.length }} on course</span>
        <span class="spacer" />
        <details class="help">
          <summary class="icon-btn" aria-label="How to queue cars"><CircleHelp :size="20" aria-hidden="true" /></summary>
          <p>
            Queue cars in the order they pull up to the start line, and keep only about three
            cars queued ahead. Type a number and tap the driver; a number only one driver has is
            queued at once. Use <strong>abc</strong> to search by name or class. Drag a car by its
            grip to move it.
          </p>
        </details>
      </div>

      <p v-if="status !== 'connected'" class="alert reconnect" role="status">
        Reconnecting… the queue below may be out of date. Cars you add are still saved.
      </p>

      <div class="cq-grid">
        <div class="entry card" :class="scanFlash && `scan-${scanFlash}`" data-testid="queuer-entry">
          <output class="typed" :class="{ empty: !text }" data-testid="typed" :aria-label="text ? `Typed ${text}` : 'Nothing typed'">
            {{ text || (letters ? 'Name or class' : 'Car number') }}
          </output>

          <ul class="matches" data-testid="matches" aria-live="polite">
            <li v-for="m in found.matches" :key="m.id">
              <button class="match" type="button" :disabled="busy" @click="add(m)">
                <span class="stripe" :style="{ background: groupOf(m.runGroupId)?.color ?? 'transparent' }" aria-hidden="true" />
                <strong class="num">{{ m.carNumber }}</strong>
                <span class="who">
                  {{ m.firstName }} {{ m.lastName }}
                  <span class="muted small">{{ m.className }}<template v-if="carOf(m)"> · {{ carOf(m) }}</template><template v-if="groupOf(m.runGroupId)"> · {{ groupOf(m.runGroupId)?.label || groupOf(m.runGroupId)?.name }}</template></span>
                </span>
              </button>
            </li>
            <li v-if="scanning" class="muted">Reading entry code…</li>
            <li v-else-if="text.trim() && found.matches.length === 0" class="muted">
              {{ found.mode === 'name' && text.trim().length < 2 ? 'Type another letter' : 'No driver waiting with that' }}
            </li>
          </ul>

          <div class="insert" data-testid="insert-at">
            <span class="muted small">New cars go</span>
            <button class="icon-btn" type="button" aria-label="Move insertion point toward the start line" @click="moveInsert(-1)">
              <ChevronUp :size="20" aria-hidden="true" />
            </button>
            <strong aria-live="polite">{{ insertLabel }}</strong>
            <button class="icon-btn" type="button" aria-label="Move insertion point toward the end" @click="moveInsert(1)">
              <ChevronDown :size="20" aria-hidden="true" />
            </button>
          </div>

          <div v-if="!letters" class="pad digits" data-testid="pad">
            <button v-for="d in DIGITS" :key="d" class="key" type="button" @click="type(d)">{{ d }}</button>
            <button class="key mode" type="button" @click="letters = true; text = ''">abc</button>
            <button class="key" type="button" @click="type('0')">0</button>
            <button class="key" type="button" aria-label="Delete last" @click="backspace"><Delete :size="24" aria-hidden="true" /></button>
          </div>
          <div v-else class="pad letters" data-testid="pad">
            <button v-for="l in LETTERS" :key="l" class="key" type="button" @click="type(l.toLowerCase())">{{ l }}</button>
            <button class="key mode" type="button" @click="letters = false; text = ''">123</button>
            <button class="key" type="button" aria-label="Delete last" @click="backspace"><Delete :size="24" aria-hidden="true" /></button>
          </div>

          <button class="btn unknown" type="button" :disabled="busy" @click="add(null)">
            <UserRoundPlus :size="18" aria-hidden="true" /> Unknown car
          </button>
        </div>

        <section class="queue-panel card" aria-labelledby="cq-queue-heading">
          <h2 id="cq-queue-heading">Queue <span class="muted small">({{ queue.length }})</span></h2>
          <ol class="queue" data-testid="queue" @pointermove="dragMove" @pointerup="dragEnd" @pointercancel="dragCancel">
            <li v-if="markerAfter === 0" class="marker" aria-hidden="true">New cars go here</li>
            <template v-for="(item, index) in queue" :key="item.id">
              <li
                class="row"
                :class="{ 'on-course-row': index < onCourse.length, next: index === onCourse.length, dragging: drag?.id === item.id, 'drop-here': drag && drag.over === index && drag.id !== item.id }"
                :data-car="item.driver.carNumber"
                :data-queue-index="index"
              >
                <span
                  class="grip"
                  role="img"
                  :aria-label="`Drag #${item.driver.carNumber} to reorder`"
                  @pointerdown="dragStart($event, item, index)"
                ><GripVertical :size="18" aria-hidden="true" /></span>
                <span class="stripe" :style="{ background: groupOf(item.driver.runGroupId)?.color ?? 'transparent' }" aria-hidden="true" />
                <strong class="num">{{ item.driver.carNumber }}</strong>
                <span class="who">
                  <span>{{ item.driver.firstName }} {{ item.driver.lastName }} <OutOfGroupTag v-if="outOfGroupOf(item.driver.runGroupId)" :group="outOfGroupOf(item.driver.runGroupId)" :running="runningGroup" /></span>
                  <span class="muted small">
                    <template v-if="index < onCourse.length">On course <RunningClock :start="onCourse[index]" :offset="clockOffset" /> · </template>
                    <template v-else-if="index === onCourse.length"><strong class="next-tag">Next</strong> · </template>{{ item.driver.className }}<template v-if="item.driverRunNumber"> · run {{ item.driverRunNumber }}</template>
                  </span>
                </span>
                <span class="moves">
                <button class="icon-btn" type="button" :disabled="index === 0" :aria-label="`Move #${item.driver.carNumber} up`" @click="move(item, -1)">
                  <ChevronUp :size="20" aria-hidden="true" />
                </button>
                <button class="icon-btn" type="button" :disabled="index === queue.length - 1" :aria-label="`Move #${item.driver.carNumber} down`" @click="move(item, 1)">
                  <ChevronDown :size="20" aria-hidden="true" />
                </button>
                </span>
                <button class="icon-btn" type="button" :aria-label="`Take #${item.driver.carNumber} out of the queue`" @click="remove(item)">
                  <Trash2 :size="18" aria-hidden="true" />
                </button>
              </li>
              <li v-if="markerAfter === item.id" class="marker" aria-hidden="true">New cars go here</li>
            </template>
            <li v-if="markerAfter === -1 && queue.length > 0" class="marker" aria-hidden="true">New cars go here</li>
          </ol>
          <p v-if="live && queue.length === 0" class="muted">No cars queued.</p>
        </section>
      </div>
    </template>
  </section>
</template>

<style scoped>
/* A phone: one column, the number pad first and the queue under it. From 40rem the console
   fills the window: the pad on the left, the queue on the right scrolling inside its panel. */
.queuer {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.cq-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
}
.cq-toolbar h1 {
  font-size: var(--font-size-4);
}
.spacer {
  flex: 1;
}
.on-course {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  font-weight: 600;
}
.cq-grid {
  display: grid;
  gap: var(--space-3);
}
.queue-panel {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-height: 0;
}
.queue-panel h2 {
  font-size: var(--font-size-3);
}
@media (min-width: 40rem) {
  .queuer {
    flex: 1;
    min-height: 0;
  }
  .cq-grid {
    flex: 1;
    /* The pad gives way before the queue does (larger theme type at 640 px). */
    grid-template-columns: minmax(0, min(22rem, 42%)) minmax(0, 1fr);
    align-items: stretch;
    min-height: 0;
  }
  .entry {
    overflow-y: auto;
  }
  .queue {
    overflow-y: auto;
    min-height: 0;
  }
}
.now {
  display: flex;
  gap: var(--space-1);
  align-items: center;
  margin: 0;
  font-weight: 600;
}
.dot {
  display: inline-block;
  width: 0.8em;
  height: 0.8em;
  border: var(--border-width) solid var(--color-border);
  border-radius: 50%;
}
.reconnect {
  border-color: var(--color-warn);
  color: var(--color-text);
}
.help summary {
  list-style: none;
  cursor: pointer;
}
.help p {
  max-width: 24rem;
}
.entry {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-height: 0;
}
/* After a scan: the queuer is looking at the car, so the card flashes as well as the toast. */
.entry.scan-ok {
  outline: var(--focus-width) solid var(--color-ok);
}
.entry.scan-bad {
  outline: var(--focus-width) solid var(--color-danger);
}
.typed {
  display: block;
  padding: var(--space-2) var(--space-3);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  background: var(--color-surface);
  font-size: var(--font-size-5);
  font-weight: 700;
  text-align: center;
}
.typed.empty {
  color: var(--color-text-muted);
  font-size: var(--font-size-4);
  font-weight: 400;
}
.matches {
  display: grid;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}
.matches:empty {
  display: none;
}
.match,
.row {
  display: flex;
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
.match {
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
  font-size: var(--font-size-4);
}
.who {
  display: grid;
  flex: 1;
  min-width: 0;
}
.small {
  font-size: var(--font-size-1);
}
.insert {
  display: flex;
  gap: var(--space-2);
  align-items: center;
}
.pad {
  display: grid;
  gap: var(--space-1);
}
.digits {
  grid-template-columns: repeat(3, 1fr);
}
.letters {
  grid-template-columns: repeat(7, 1fr);
}
.key {
  display: grid;
  place-items: center;
  min-height: var(--tap-target);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-4);
  font-weight: 600;
  cursor: pointer;
}
.digits .key {
  min-height: calc(var(--tap-target) * 1.4);
}
.key.mode {
  font-size: var(--font-size-2);
}
.unknown {
  justify-self: start;
}
.queue {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}
.row {
  flex: none;
}
.row.on-course-row {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}
.row.next {
  border-color: var(--color-text-muted);
}
.next-tag {
  color: var(--color-text);
}
.row.dragging {
  opacity: 0.6;
}
.row.drop-here {
  box-shadow: 0 calc(var(--border-width) * -3) 0 var(--color-accent);
}
.moves {
  display: flex;
  flex: none;
}
/* A narrow queue (half a laptop, a phone): the move buttons stack, so names keep their room. */
@container (max-width: 26rem) {
  .moves {
    flex-direction: column;
  }
  .moves .icon-btn {
    min-height: calc(var(--tap-target) * 0.8);
  }
}
.who {
  overflow-wrap: anywhere;
}
.grip {
  display: grid;
  flex: none;
  place-items: center;
  align-self: stretch;
  width: var(--space-5);
  color: var(--color-text-muted);
  cursor: grab;
  touch-action: none;
}
.marker {
  padding: 0 var(--space-2);
  border-top: var(--border-width) dashed var(--color-accent);
  color: var(--color-accent);
  font-size: var(--font-size-1);
}
</style>
