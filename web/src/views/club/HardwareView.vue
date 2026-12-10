<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { ApiError } from '../../api/client.js';
import * as hardwareApi from '../../api/hardware.js';
import PageHeader from '../../components/PageHeader.vue';
import SelectField from '../../components/SelectField.vue';
import {
  batteryRows,
  DISPLAY_OPTIONS,
  INTERFACE_OPTIONS,
  logTime,
  portOptions,
  SPEED_OPTIONS,
  sizeText,
  speedOf,
  stateLabel,
} from '../../hardware.js';
import { useConfirmStore } from '../../stores/confirm.js';
import { useToastsStore } from '../../stores/toasts.js';

// The Hardware page (phase 5, P5.5): connect the timer, watch what it sends, reset it, and
// replay recordings. The timer is one per install; it feeds the live event. Status is polled
// every 2 s while the page is open (one operator page, so no stream is needed).

const toasts = useToastsStore();
const confirm = useConfirmStore();

/** @type {import('vue').Ref<import('../../api/hardware.js').HardwareReply | null>} */
const reply = ref(null);
const loadError = ref('');
const status = computed(() => reply.value?.status ?? null);
const state = computed(() => (status.value ? stateLabel(status.value.state) : null));

/** @type {import('vue').Ref<import('../../hardware.js').HardwareSettings>} */
const form = ref({ enabled: false, port: '', interface: '', recordRaw: true, display: '' });
/** @type {import('vue').Ref<Record<string, string>>} */
const fields = ref({});
const busy = ref(false);
/** @type {import('vue').Ref<{ path: string, manufacturer?: string }[]>} */
const ports = ref([]);
const portsNote = ref('');

/** @type {import('vue').Ref<{ name: string, size: number, modifiedAt: number }[]>} */
const captures = ref([]);
const replayFile = ref('');
const replaySpeed = ref('1');

const log = computed(() => (status.value?.log ?? []).slice().reverse());
const battery = computed(() => batteryRows(status.value?.battery ?? null));
const portChoices = computed(() => portOptions(ports.value, form.value.port));
const captureChoices = computed(() => [
  { value: '', label: captures.value.length ? 'Choose a recording' : 'No recordings yet' },
  ...captures.value.map((c) => ({ value: c.name, label: `${c.name} (${sizeText(c.size)})` })),
]);

/** @type {ReturnType<typeof setTimeout> | null} */
let timer = null;
let stopped = false;

async function refresh() {
  try {
    reply.value = await hardwareApi.getHardware();
    loadError.value = '';
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : String(err);
  }
}

let polls = 0;
function poll() {
  if (stopped) return;
  timer = setTimeout(async () => {
    if (document.visibilityState === 'visible') {
      await refresh();
      // New raw recordings appear (and rotated ones go) while the timer runs: refresh the list
      // every 10 s or so, not on every status poll.
      if (++polls % 5 === 0) await loadCaptures();
    }
    poll();
  }, 2000);
}

async function loadPorts() {
  try {
    const result = await hardwareApi.listPorts();
    ports.value = result.ports;
    portsNote.value = result.error ? `Serial ports can’t be listed: ${result.error}` : '';
  } catch (err) {
    portsNote.value = err instanceof Error ? err.message : String(err);
  }
}

async function loadCaptures() {
  try {
    captures.value = (await hardwareApi.listCaptures()).items;
  } catch {
    captures.value = [];
  }
}

onMounted(async () => {
  await refresh();
  if (reply.value) form.value = { ...reply.value.status.settings };
  await Promise.all([loadPorts(), loadCaptures()]);
  poll();
});
onBeforeUnmount(() => {
  stopped = true;
  if (timer) clearTimeout(timer);
});

/**
 * @param {() => Promise<import('../../api/hardware.js').HardwareReply>} call
 * @returns {Promise<boolean>} whether it worked
 */
async function act(call, done = '') {
  busy.value = true;
  try {
    reply.value = await call();
    if (done) toasts.success(done);
    return true;
  } catch (err) {
    if (err instanceof ApiError && err.fields) fields.value = err.fields;
    toasts.error(err instanceof Error ? err.message : String(err));
    return false;
  } finally {
    busy.value = false;
  }
}

async function save() {
  fields.value = {};
  const ok = await act(() => hardwareApi.saveHardware(form.value), 'Hardware settings saved');
  // After a failed save the form keeps what was typed, so it can be sent again.
  if (ok && reply.value) form.value = { ...reply.value.status.settings };
}

async function resetAll() {
  const ok = await confirm.ask({
    title: 'Clear every car on course?',
    message: 'The timer forgets all starts. Use this when the cars on course no longer match the timer.',
    confirmLabel: 'Clear',
    danger: true,
  });
  if (ok) await act(() => hardwareApi.hardwareAction('reset-all'), 'Cars on course cleared');
}

async function startReplay() {
  if (!replayFile.value) return;
  const ok = await confirm.ask({
    title: `Replay ${replayFile.value}?`,
    message: `Its starts and finishes go into the live event, ${reply.value?.live?.name ?? ''}, like real timer data. Use a test event.`,
    confirmLabel: 'Replay',
  });
  if (ok) await act(() => hardwareApi.replay(replayFile.value, speedOf(replaySpeed.value)));
}
</script>

<template>
  <section class="stack">
    <PageHeader title="Timing hardware" />
    <p v-if="loadError" class="alert" role="alert">{{ loadError }}</p>
    <p v-if="!status && !loadError" class="muted">Loading…</p>

    <template v-if="status && state">
      <div class="card status" aria-live="polite">
        <p>
          <span class="badge" :class="`tone-${state.tone}`" data-testid="hardware-state">{{ state.label }}</span>
          <span v-if="status.replay"> {{ status.replay.name }}</span>
        </p>
        <p v-if="status.error" class="alert" role="alert">{{ status.error }}</p>
        <p v-if="status.garbled" class="alert" role="alert" data-testid="garbled-hint">
          The timer is sending data that can't be read. Check that the interface below matches the
          timer, that the timer is set to 9600 baud, and the cable.
        </p>
        <p>
          Live event:
          <strong v-if="reply?.live">{{ reply.live.name }}</strong>
          <span v-else class="muted">none (times are not recorded until an event is live)</span>
        </p>
        <p>Cars on course (timer): {{ status.onCourse }}</p>
        <p class="muted small" data-testid="left-course-hint">
          A car that drives off the course without finishing: press <strong>Left course</strong> on
          that car in the Time Keeper. It gets a DNF and the timer drops its start.
        </p>
        <div class="row">
          <button class="btn" type="button" :disabled="busy" @click="act(() => hardwareApi.hardwareAction('restart'))">
            Reconnect
          </button>
          <button class="btn" type="button" :disabled="busy" @click="act(() => hardwareApi.hardwareAction('stop'))">
            Disconnect
          </button>
        </div>
      </div>

      <div class="card stack">
        <h2>Timer buttons</h2>
        <p class="muted">For a timer without its own reset buttons (TLink), or when the timer and the course disagree.</p>
        <div class="row">
          <button class="btn" type="button" :disabled="busy" @click="act(() => hardwareApi.hardwareAction('reset-start'), 'Last start removed')">
            Reset start
          </button>
          <button class="btn" type="button" :disabled="busy" @click="act(() => hardwareApi.hardwareAction('reset-finish'), 'Last finish put back on course')">
            Reset finish
          </button>
          <button class="btn btn-danger" type="button" :disabled="busy" @click="resetAll">Clear all on course</button>
        </div>
      </div>

      <form class="form card" novalidate @submit.prevent="save">
        <h2>Connection</h2>
        <label class="check">
          <input v-model="form.enabled" type="checkbox" />
          Use timing hardware
        </label>
        <div class="row end">
          <SelectField v-model="form.port" label="Serial port" :options="portChoices" :error="fields.port" />
          <button class="btn" type="button" @click="loadPorts">Refresh ports</button>
        </div>
        <p v-if="portsNote" class="muted">{{ portsNote }}</p>
        <SelectField v-model="form.interface" label="Interface" :options="INTERFACE_OPTIONS" :error="fields.interface" />
        <SelectField v-model="form.display" label="Scoreboard" :options="DISPLAY_OPTIONS" :error="fields.display" />
        <p class="muted">The scoreboard shows each finish time. It is sent down the timer's cable, so the board must hang off the timer's interface.</p>
        <label class="check">
          <input v-model="form.recordRaw" type="checkbox" />
          Keep recordings of what the timer sends (for replaying a problem later)
        </label>
        <p class="muted">Splits come from the live event's settings ({{ reply?.live?.numberOfSplits ?? 0 }}).</p>
        <div class="form-actions">
          <button class="btn btn-primary" type="submit" :disabled="busy">Save and connect</button>
        </div>
      </form>

      <div v-if="battery.length" class="card">
        <h2>Batteries</h2>
        <table>
          <thead><tr><th scope="col">Sensor</th><th scope="col">Level (0–9)</th></tr></thead>
          <tbody>
            <tr v-for="row in battery" :key="row.sensor" :class="{ low: row.low }">
              <td>{{ row.sensor }}</td>
              <td>{{ row.level }}<span v-if="row.low"> (low)</span></td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="card">
        <h2>What the timer sent</h2>
        <p v-if="!log.length" class="muted">Nothing yet.</p>
        <ol v-else class="log" aria-label="Timer log, newest first">
          <li v-for="(line, i) in log" :key="`${line.at}-${i}`" :class="`level-${line.level}`">
            <time>{{ logTime(line.at) }}</time> {{ line.text }}
          </li>
        </ol>
      </div>

      <form class="form card" novalidate @submit.prevent="startReplay">
        <h2>Replay a recording</h2>
        <p class="muted">Plays a recording from the data folder's captures into the live event, as if the timer sent it.</p>
        <SelectField v-model="replayFile" label="Recording" :options="captureChoices" />
        <SelectField v-model="replaySpeed" label="Speed" :options="SPEED_OPTIONS" />
        <div class="form-actions">
          <button class="btn" type="submit" :disabled="busy || !replayFile || !reply?.live">Replay</button>
          <a v-if="replayFile" class="btn" :href="hardwareApi.captureUrl(replayFile)" download>Download</a>
        </div>
      </form>
    </template>
  </section>
</template>

<style scoped>
.row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.row.end {
  align-items: end;
}
.badge {
  display: inline-block;
  padding: var(--space-1) var(--space-2);
  border-radius: var(--radius-1);
  border: var(--border-width) solid var(--color-border);
  font-weight: 600;
}
.tone-ok {
  border-color: var(--color-ok);
  color: var(--color-ok);
}
.tone-warn {
  border-color: var(--color-warn);
  color: var(--color-warn);
}
.tone-bad {
  border-color: var(--color-danger);
  color: var(--color-danger);
}
.log {
  list-style: none;
  margin: 0;
  padding: 0;
  font-family: var(--font-mono);
  max-height: 20rem;
  overflow-y: auto;
}
.log time {
  color: var(--color-text-muted);
}
.level-warn {
  color: var(--color-warn);
}
.level-error {
  color: var(--color-danger);
}
.low td {
  color: var(--color-danger);
  font-weight: 600;
}
</style>
