<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<script setup>
import { Check } from '@lucide/vue';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { ApiError } from '../../api/client.js';
import * as hardwareApi from '../../api/hardware.js';
import PageHeader from '../../components/PageHeader.vue';
import SelectField from '../../components/SelectField.vue';
import {
  batteryRows,
  DISPLAY_OPTIONS,
  INTERFACE_OPTIONS,
  interfaceLabel,
  logTime,
  portOptions,
  SPEED_OPTIONS,
  setupSteps,
  sizeText,
  speedOf,
  stateHelp,
  stateLabel,
} from '../../hardware.js';
import { useConfirmStore } from '../../stores/confirm.js';
import { useToastsStore } from '../../stores/toasts.js';

// The Hardware page (phase 5, P5.5): connect the timer, watch what it sends, reset it, and
// replay recordings. The timer is one per install; it feeds the live event. Status is polled
// every 2 s while the page is open (one operator page, so no stream is needed).
// UI redesign step 20: the status in plain words up top with the setup steps until the timer is
// connected, the course fixes each with when to use it, and the settings, batteries and recordings
// beside them on a laptop. The Recordings card is where the timer capture kit (P5.9) will go.

const toasts = useToastsStore();
const confirm = useConfirmStore();

/** @type {import('vue').Ref<import('../../api/hardware.js').HardwareReply | null>} */
const reply = ref(null);
const loadError = ref('');
const status = computed(() => reply.value?.status ?? null);
const state = computed(() => (status.value ? stateLabel(status.value.state) : null));
const live = computed(() => reply.value?.live ?? null);
const help = computed(() => (status.value ? stateHelp(status.value, live.value) : ''));
const steps = computed(() => (status.value ? setupSteps(status.value, live.value) : []));
/** The setup steps stay until the timer works; a replay hides them (it needs no timer). */
const showSteps = computed(
  () => status.value?.state !== 'replaying' && steps.value.some((s) => !s.done),
);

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
  <section class="stack hw-page">
    <PageHeader title="Timing hardware" description="Connect the timer, see what it sends, and fix the cars on course when the timer and the course disagree." />
    <p v-if="loadError" class="alert" role="alert">{{ loadError }}</p>
    <p v-if="!status && !loadError" class="muted">Loading…</p>

    <div v-if="status && state" class="hw-grid">
      <div class="hw-col hw-main">
        <div class="card hw-status" :class="`tone-${state.tone}`" aria-live="polite">
          <div class="status-top">
            <span class="state-pill" data-testid="hardware-state">{{ state.label }}</span>
            <p class="status-help">
              {{ help }}<template v-if="status.replay"> ({{ status.replay.name }})</template>
            </p>
          </div>
          <p v-if="status.error" class="alert" role="alert">{{ status.error }}</p>
          <p v-if="status.garbled" class="alert" role="alert" data-testid="garbled-hint">
            The timer is sending data that can't be read. Check that the interface below matches the
            timer, that the timer is set to 9600 baud, and the cable.
          </p>
          <dl class="facts">
            <div>
              <dt>Live event</dt>
              <dd v-if="live">{{ live.name }}</dd>
              <dd v-else class="muted">None: times are not recorded</dd>
            </div>
            <div>
              <dt>Timer</dt>
              <dd>{{ interfaceLabel(status.settings.interface) || 'Not chosen' }}</dd>
            </div>
            <div>
              <dt>Port</dt>
              <dd :class="{ port: status.settings.port }">{{ status.settings.port || 'Not chosen' }}</dd>
            </div>
            <div class="on-course">
              <dt>Cars on course</dt>
              <dd data-testid="hardware-on-course">{{ status.onCourse }}</dd>
            </div>
          </dl>
          <div v-if="status.settings.enabled || status.replay" class="row">
            <button class="btn" type="button" :disabled="busy" @click="act(() => hardwareApi.hardwareAction('restart'))">
              Reconnect
            </button>
            <button class="btn" type="button" :disabled="busy" @click="act(() => hardwareApi.hardwareAction('stop'))">
              Disconnect
            </button>
          </div>
        </div>

        <div v-if="showSteps" class="card stack hw-steps" data-testid="hardware-steps">
          <h2>Get the timer going</h2>
          <ol class="steps">
            <li v-for="(step, i) in steps" :key="step.key" :class="{ done: step.done }">
              <span class="step-mark" aria-hidden="true">
                <Check v-if="step.done" :size="16" />
                <template v-else>{{ i + 1 }}</template>
              </span>
              <span>
                <strong>{{ step.label }}</strong>
                <span class="visually-hidden">{{ step.done ? '(done)' : '(to do)' }}</span>
                <span class="muted step-detail">{{ step.detail }}</span>
              </span>
            </li>
          </ol>
        </div>

        <div class="card stack hw-fix">
          <h2>Fix the cars on course</h2>
          <p class="muted">For a timer without its own reset buttons (TLink), or when the timer and the course disagree.</p>
          <ul class="fixes">
            <li>
              <button class="btn" type="button" :disabled="busy" @click="act(() => hardwareApi.hardwareAction('reset-start'), 'Last start removed')">
                Reset start
              </button>
              <span class="muted">A start went off by mistake (someone walked through the beam). Removes the newest car on course.</span>
            </li>
            <li>
              <button class="btn" type="button" :disabled="busy" @click="act(() => hardwareApi.hardwareAction('reset-finish'), 'Last finish put back on course')">
                Reset finish
              </button>
              <span class="muted">A finish went off too early. Puts the last car that finished back on course.</span>
            </li>
            <li>
              <button class="btn btn-danger" type="button" :disabled="busy" @click="resetAll">Clear all on course</button>
              <span class="muted">The cars on course no longer match the timer. The timer forgets every start.</span>
            </li>
          </ul>
          <p class="muted hint" data-testid="left-course-hint">
            A car that drives off the course without finishing: press <strong>Left course</strong> on
            that car in the Time Keeper. It gets a DNF and the timer drops its start.
          </p>
        </div>

        <div class="card stack hw-log">
          <h2>What the timer sent</h2>
          <p v-if="!log.length" class="muted">Nothing yet. Each start, finish and message shows here, newest first.</p>
          <ol v-else class="log" aria-label="Timer log, newest first">
            <li v-for="(line, i) in log" :key="`${line.at}-${i}`" :class="`level-${line.level}`">
              <time>{{ logTime(line.at) }}</time> {{ line.text }}
            </li>
          </ol>
        </div>
      </div>

      <div class="hw-col hw-side">
        <form id="connection" class="form card hw-connection" novalidate @submit.prevent="save">
          <h2>Connection</h2>
          <label class="check">
            <input v-model="form.enabled" type="checkbox" />
            Use timing hardware
          </label>
          <SelectField v-model="form.interface" label="Interface" :options="INTERFACE_OPTIONS" :error="fields.interface" />
          <div class="port-row">
            <SelectField v-model="form.port" label="Serial port" :options="portChoices" :error="fields.port" />
            <button class="btn" type="button" @click="loadPorts">Refresh ports</button>
          </div>
          <p v-if="portsNote" class="muted">{{ portsNote }}</p>
          <SelectField v-model="form.display" label="Scoreboard" :options="DISPLAY_OPTIONS" :error="fields.display" />
          <p class="muted">The scoreboard shows each finish time. It is sent down the timer's cable, so the board must hang off the timer's interface.</p>
          <label class="check">
            <input v-model="form.recordRaw" type="checkbox" />
            Keep recordings of what the timer sends (for replaying a problem later)
          </label>
          <p class="muted">Splits come from the live event's settings ({{ live?.numberOfSplits ?? 0 }}).</p>
          <div class="form-actions">
            <button class="btn btn-primary" type="submit" :disabled="busy">Save and connect</button>
          </div>
        </form>

        <div v-if="battery.length" class="card stack">
          <h2>Batteries</h2>
          <ul class="batteries" aria-label="Sensor batteries, 0 to 9">
            <li v-for="row in battery" :key="row.sensor" :class="{ low: row.low }">
              <span class="sensor">Sensor {{ row.sensor }}</span>
              <span class="bar" aria-hidden="true"><span :style="{ width: `${(row.level / 9) * 100}%` }" /></span>
              <span class="level">{{ row.level }}<span v-if="row.low"> (low)</span></span>
            </li>
          </ul>
        </div>

        <form class="form card hw-recordings" novalidate @submit.prevent="startReplay">
          <h2>Recordings</h2>
          <p class="muted">Play a recording from the data folder's captures into the live event, as if the timer sent it, or download it to send with a problem report.</p>
          <SelectField v-model="replayFile" label="Recording" :options="captureChoices" />
          <SelectField v-model="replaySpeed" label="Speed" :options="SPEED_OPTIONS" />
          <div class="form-actions">
            <button class="btn" type="submit" :disabled="busy || !replayFile || !live">Replay</button>
            <a v-if="replayFile" class="btn" :href="hardwareApi.captureUrl(replayFile)" download>Download</a>
          </div>
          <p v-if="!live" class="muted">Replay needs a live event (use a test event).</p>
        </form>
      </div>
    </div>
  </section>
</template>

<style scoped>
/* UI redesign step 20: one column on a phone or a tablet in portrait, ordered for setting up
   (status, steps, connection, then the fixes); on a laptop the settings sit beside the status. */
.hw-grid {
  display: grid;
  gap: var(--space-4);
  align-items: start;
}
.hw-col {
  display: contents;
}
/* The side cards take their column's width (a form card is otherwise capped for reading). */
.hw-side > .card {
  max-width: none;
}
.hw-status {
  order: 1;
}
.hw-steps {
  order: 2;
}
.hw-connection {
  order: 3;
}
.hw-fix {
  order: 4;
}
.hw-log {
  order: 6;
}
.hw-recordings {
  order: 7;
}
.hw-side > .card:not(.hw-connection, .hw-recordings) {
  order: 5;
}
@media (min-width: 64rem) {
  .hw-grid {
    grid-template-columns: minmax(0, 3fr) minmax(20rem, 2fr);
    max-width: 90rem;
  }
  .hw-col {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-width: 0;
  }
}
.row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.hw-status {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  border-left: var(--space-2) solid var(--color-border);
}
.status-top {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  align-items: center;
}
.state-pill {
  display: inline-block;
  padding: var(--space-1) var(--space-3);
  border: var(--border-width) solid currentcolor;
  border-radius: var(--radius-pill);
  color: var(--color-text-muted);
  font-size: var(--font-size-3);
  font-weight: 700;
}
.status-help {
  flex: 1 1 16rem;
  margin: 0;
}
.tone-ok {
  border-left-color: var(--color-ok);
}
.tone-ok .state-pill {
  color: var(--color-ok);
}
.tone-warn {
  border-left-color: var(--color-warn);
}
.tone-warn .state-pill {
  color: var(--color-warn);
}
.tone-bad {
  border-left-color: var(--color-danger);
}
.tone-bad .state-pill {
  color: var(--color-danger);
}
.facts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
  gap: var(--space-3);
  margin: 0;
}
.facts div {
  min-width: 0;
}
.facts dt {
  color: var(--color-text-muted);
  font-size: var(--font-size-1);
}
.facts dd {
  margin: 0;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.facts .port {
  font-family: var(--font-mono);
}
.on-course dd {
  font-size: var(--font-size-5);
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}
.steps {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}
.steps li {
  display: flex;
  gap: var(--space-3);
  align-items: flex-start;
}
.step-mark {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 1.75rem;
  height: 1.75rem;
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-pill);
  font-weight: 700;
}
.steps .done .step-mark {
  border-color: var(--color-ok);
  background: var(--color-ok);
  color: var(--color-surface);
}
.steps .done strong {
  color: var(--color-text-muted);
}
.step-detail {
  display: block;
  font-size: var(--font-size-1);
  overflow-wrap: anywhere;
}
.fixes {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}
.fixes li {
  display: grid;
  grid-template-columns: 12.5rem minmax(0, 1fr);
  gap: var(--space-3);
  align-items: center;
}
@media (max-width: 29.99rem) {
  .fixes li {
    grid-template-columns: 1fr;
    gap: var(--space-1);
  }
}
.hint {
  padding-top: var(--space-3);
  border-top: var(--border-width) solid var(--color-border-subtle);
}
.port-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: end;
}
.port-row > :first-child {
  flex: 1 1 12rem;
  min-width: 0;
}
.log {
  list-style: none;
  margin: 0;
  padding: 0;
  font-family: var(--font-mono);
  font-size: var(--font-size-1);
  max-height: 24rem;
  overflow-y: auto;
}
.log li {
  padding-block: var(--space-1);
  border-bottom: var(--border-width) solid var(--color-border-subtle);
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
.batteries {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}
.batteries li {
  display: grid;
  grid-template-columns: 5.5rem minmax(0, 1fr) 4.5rem;
  gap: var(--space-3);
  align-items: center;
}
.bar {
  height: 0.75rem;
  border-radius: var(--radius-pill);
  background: var(--color-surface-2);
  overflow: hidden;
}
.bar span {
  display: block;
  height: 100%;
  background: var(--color-ok);
}
.low .bar span {
  background: var(--color-danger);
}
.low .level {
  color: var(--color-danger);
  font-weight: 600;
}
</style>
