<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!--
  Living style guide: every shared component and token in one place, so new screens reuse them
  instead of inventing their own (conventions §7, "UI rules"). Not linked from the app; open
  /dev/ui directly.
-->
<script setup>
import { Plus, Trash2 } from '@lucide/vue';
import { ref } from 'vue';
import AppDialog from '../../components/AppDialog.vue';
import AuthCard from '../../components/AuthCard.vue';
import ClassPicker from '../../components/ClassPicker.vue';
import DeskHeader from '../../components/DeskHeader.vue';
import EmptyState from '../../components/EmptyState.vue';
import FileDrop from '../../components/FileDrop.vue';
import FilterChips from '../../components/FilterChips.vue';
import FormField from '../../components/FormField.vue';
import PageHeader from '../../components/PageHeader.vue';
import ResultsTable from '../../components/ResultsTable.vue';
import RunGroupBadge from '../../components/RunGroupBadge.vue';
import SearchField from '../../components/SearchField.vue';
import SelectField from '../../components/SelectField.vue';
import ThemeMenu from '../../components/ThemeMenu.vue';
import TimeCell from '../../components/TimeCell.vue';
import TtodCard from '../../components/TtodCard.vue';
import { overallOrder, statCards } from '../../results.js';
import { useConfirmStore } from '../../stores/confirm.js';
import { useToastsStore } from '../../stores/toasts.js';

const toasts = useToastsStore();
const confirm = useConfirmStore();

// Desk screens (check-in, tech, registration): a filter and its counts.
const deskFilter = ref('all');
const kitUser = ref('');
const DESK_FILTERS = [
  { value: 'all', label: 'All', count: 42 },
  { value: 'waiting', label: 'Not checked in', count: 9 },
  { value: 'done', label: 'Checked in', count: 33 },
];

const COLORS = [
  'bg',
  'surface',
  'text',
  'text-muted',
  'border',
  'accent',
  'accent-text',
  'focus',
  'ok',
  'warn',
  'danger',
];
const RUN_GROUPS = ['red', 'blue', 'green', 'yellow', 'orange', 'purple', 'white'];
const SPACES = [1, 2, 3, 4, 5, 6, 7];
const FONT_SIZES = [1, 2, 3, 4, 5, 6];

const text = ref('');
const withError = ref('ab');
const choice = ref('time_keeper');
const checked = ref(true);
const number = ref(3);
const notes = ref('');
const search = ref('');
const radio = ref('a');
const dialogOpen = ref(false);
const lastAnswer = ref('');

// Made-up results for the result components (P6.1).
const SAMPLE_GROUP = { id: 1, name: 'Red', color: 'var(--run-group-red)', label: 'Novice' };
/** @param {number} id @param {object} more */
const sampleDriver = (id, more) => ({
  id,
  carNumber: String(id * 11),
  firstName: ['Avery', 'Blake', 'Casey'][id - 1],
  // One long unbroken surname shows the row wrapping it on a phone instead of overflowing.
  lastName: id === 2 ? 'Samplesonfortheverylongsurnamecheck' : 'Sample',
  className: 'SS',
  paxClass: '',
  isLadies: id === 2,
  isFun: false,
  runGroupId: 1,
  bestMs: 0,
  bestPaxMs: 0,
  totalRuns: 0,
  countedRuns: 0,
  totalCones: 0,
  rankOverall: 0,
  diffOverallMs: 0,
  diffPrevOverallMs: 0,
  rankPax: 0,
  diffPaxMs: 0,
  diffPrevPaxMs: 0,
  rankClass: 0,
  diffClassMs: 0,
  diffPrevClassMs: 0,
  ...more,
});
const sampleDrivers = overallOrder([
  sampleDriver(1, { bestMs: 45123, rankOverall: 1, rankClass: 1, totalCones: 1 }),
  sampleDriver(2, { bestMs: 45635, rankOverall: 2, rankClass: 2, diffPrevOverallMs: 512 }),
  sampleDriver(3, {}),
]);
/** @param {number} id @param {number} n @param {object} more */
const sampleRun = (id, n, more) => ({
  id: id * 10 + n,
  participantId: id,
  runNumber: id * 10 + n,
  driverRunNumber: n,
  status: 'F',
  rawMs: 0,
  cones: 0,
  penalty: '',
  totalMs: 0,
  paxMs: 0,
  ...more,
});
const sampleRuns = new Map([
  [
    1,
    [
      sampleRun(1, 1, { rawMs: 46000, cones: 1, totalMs: 48000 }),
      sampleRun(1, 2, { rawMs: 45123, totalMs: 45123 }),
      sampleRun(1, 3, { rawMs: 44900, penalty: 'dnf', totalMs: 44900 }),
    ],
  ],
]);
const sampleStats = statCards(
  {
    ttod: { participantId: 1, ms: 45123 },
    pax: { participantId: 1, ms: 38670 },
    mens: { participantId: 1, ms: 45123 },
    womens: { participantId: 2, ms: 45635 },
    fun: { participantId: null, ms: 0 },
    coneKiller: { participantId: 1, count: 1 },
    mostDnfs: { participantId: null, count: 0 },
    mostReruns: { participantId: null, count: 0 },
  },
  sampleDrivers,
);
const pickedClass = ref('');
const sampleOpen = ref(new Set([1]));
const sampleStarred = ref(new Set(['22']));
/** @param {number} id */
function toggleSample(id) {
  const next = new Set(sampleOpen.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  sampleOpen.value = next;
}
/** @param {string} car */
function starSample(car) {
  const next = new Set(sampleStarred.value);
  if (next.has(car)) next.delete(car);
  else next.add(car);
  sampleStarred.value = next;
}

async function askConfirm() {
  const ok = await confirm.ask({
    title: 'Delete this run?',
    message: 'The example confirm dialog. Nothing is deleted.',
    confirmLabel: 'Delete',
    danger: true,
  });
  lastAnswer.value = ok ? 'Confirmed' : 'Cancelled';
}
</script>

<template>
  <section class="stack ui-kit">
    <PageHeader
      title="UI kit"
      description="The shared components and design tokens. Build new screens from these."
    >
      <template #actions><ThemeMenu /></template>
    </PageHeader>

    <h2>Colors</h2>
    <ul class="swatches">
      <li v-for="name in COLORS" :key="name">
        <span class="swatch" :style="{ background: `var(--color-${name})` }" />
        <code>--color-{{ name }}</code>
      </li>
    </ul>
    <h3>Run groups</h3>
    <p class="muted">Always show the group name too; color is never the only signal.</p>
    <ul class="swatches">
      <li v-for="name in RUN_GROUPS" :key="name">
        <span class="swatch" :style="{ background: `var(--run-group-${name})` }" />
        <code>--run-group-{{ name }}</code>
      </li>
    </ul>

    <h2>Type</h2>
    <p v-for="n in FONT_SIZES" :key="n" :style="{ fontSize: `var(--font-size-${n})` }">
      <code>--font-size-{{ n }}</code> Top time 45.123
    </p>
    <p class="mono">.mono for times and car numbers: 45.123 · 1:02.004 · #42</p>

    <h2>Spacing</h2>
    <ul class="spaces">
      <li v-for="n in SPACES" :key="n">
        <span class="space-bar" :style="{ width: `var(--space-${n})` }" />
        <code>--space-{{ n }}</code>
      </li>
    </ul>

    <h2>Buttons</h2>
    <div class="row">
      <button class="btn btn-primary" type="button"><Plus :size="18" aria-hidden="true" /> Primary</button>
      <button class="btn" type="button">Default</button>
      <button class="btn btn-danger" type="button"><Trash2 :size="18" aria-hidden="true" /> Danger</button>
      <button class="btn" type="button" disabled>Disabled</button>
      <button class="btn-link" type="button">Link button</button>
      <button class="icon-btn" type="button" aria-label="Icon button"><Plus :size="18" aria-hidden="true" /></button>
    </div>

    <h2>Form fields</h2>
    <p class="muted">
      Every text box, number box, select and text area shares one look from base.css: same height,
      padding, border, corner and focus ring in every theme. Use the components; plain controls
      inside a view get the same look.
    </p>
    <div class="form" data-testid="kit-form">
      <FormField v-model="text" label="Text field" hint="A hint under the field" />
      <FormField v-model="withError" label="Field with an error" error="Use at least 3 characters" />
      <label class="kit-field">
        Number box
        <input v-model.number="number" type="number" min="0" />
      </label>
      <SelectField
        v-model="choice"
        label="Select field"
        :options="[
          { value: 'time_keeper', label: 'Time Keeper' },
          { value: 'registrar', label: 'Registrar' },
        ]"
      />
      <SelectField
        v-model="choice"
        label="Disabled select"
        disabled
        :options="[{ value: 'time_keeper', label: 'Time Keeper' }]"
      />
      <label class="kit-field">
        Text area
        <textarea v-model="notes" rows="3" />
      </label>
      <SearchField v-model="search" label="Search field" placeholder="Car number or name" />
      <div class="row" data-testid="kit-inline">
        <input v-model="text" aria-label="Plain text box" placeholder="Plain input" />
        <select v-model="choice" aria-label="Plain select">
          <option value="time_keeper">Time Keeper</option>
          <option value="registrar">Registrar</option>
        </select>
        <button class="btn" type="button">Button</button>
      </div>
      <label class="check"><input v-model="checked" type="checkbox" /> Checkbox</label>
      <fieldset class="kit-radios">
        <legend>Radio buttons</legend>
        <label class="check"><input v-model="radio" type="radio" value="a" /> First choice</label>
        <label class="check"><input v-model="radio" type="radio" value="b" /> Second choice</label>
      </fieldset>
      <label class="check check-top">
        <input type="checkbox" />
        <span>
          A checkbox whose label runs to two lines uses check-top
          <span class="muted">(the box lines up with the first line)</span>
        </span>
      </label>
    </div>

    <h2>Messages</h2>
    <p class="alert" role="alert">An alert for an error the person must read.</p>
    <div class="row">
      <button class="btn" type="button" @click="toasts.push('Saved the info toast')">Info toast</button>
      <button class="btn" type="button" @click="toasts.success('Club settings saved')">Success toast</button>
      <button class="btn" type="button" @click="toasts.error(new Error('Cannot reach the server'))">
        Error toast
      </button>
    </div>

    <h2>Dialogs</h2>
    <div class="row">
      <button class="btn" type="button" @click="dialogOpen = true">Open a dialog</button>
      <button class="btn" type="button" @click="askConfirm">Ask to confirm</button>
      <span v-if="lastAnswer" class="muted" data-testid="confirm-answer">{{ lastAnswer }}</span>
    </div>
    <AppDialog v-model:open="dialogOpen" title="Example dialog">
      <div class="stack">
        <p>Built on &lt;dialog&gt;: Escape and focus trapping come from the browser.</p>
        <div class="form-actions">
          <button class="btn btn-primary" type="button" @click="dialogOpen = false">Close</button>
        </div>
      </div>
    </AppDialog>

    <h2>Empty state</h2>
    <EmptyState title="No events yet" text="Create the first event of the season.">
      <button class="btn btn-primary" type="button">Create event</button>
    </EmptyState>

    <h2>Card</h2>
    <div class="card">A card groups related content on a surface.</div>

    <h2>Desk header and filter chips</h2>
    <p class="muted">The top of a desk screen (check-in, tech, registration): progress, then filters with counts.</p>
    <div class="card stack" data-testid="kit-desk">
      <DeskHeader title="Driver check-in" :level="3" :done="33" :total="42" label="checked in" extra="session 1">
        <template #actions>
          <button class="btn" type="button">Print list</button>
        </template>
      </DeskHeader>
      <FilterChips v-model="deskFilter" :options="DESK_FILTERS" label="Show" />
      <p class="muted">Showing: {{ DESK_FILTERS.find((f) => f.value === deskFilter)?.label }}</p>
    </div>

    <h2>File drop</h2>
    <p class="muted">Where an import starts: a button for the file, or drop it on the card. Nothing is read here.</p>
    <FileDrop
      label="Sample file"
      title="From a spreadsheet"
      :level="3"
      hint="A CSV file, up to 1 MB."
      accept=".csv,text/csv"
    />

    <h2>Sign-in card</h2>
    <p class="muted">Log in, worker login, setup and change password: one card in the middle of the window.</p>
    <AuthCard title="Log in" :level="3" subtitle="AXti.me RM" data-testid="kit-auth">
      <form class="form" novalidate @submit.prevent>
        <FormField v-model="kitUser" label="Username" autocomplete="off" />
        <div class="form-actions">
          <button class="btn btn-primary" type="submit">Log in</button>
        </div>
      </form>
      <template #after>
        <a href="#kit-auth-after">A link under the card</a>
      </template>
    </AuthCard>

    <h2>Results</h2>
    <p class="muted">Shared by the public results screens (Phase 6). Made-up drivers.</p>
    <div class="row">
      <TimeCell :run="{ rawMs: 45123, cones: 0, penalty: '' }" best />
      <TimeCell :run="{ rawMs: 46000, cones: 2, penalty: '' }" />
      <TimeCell :run="{ rawMs: 44900, cones: 0, penalty: 'dnf' }" />
      <TimeCell :run="{ rawMs: 0, cones: 0, penalty: 'rerun' }" />
      <RunGroupBadge :group="SAMPLE_GROUP" />
    </div>
    <ClassPicker v-model="pickedClass" :classes="['SS', 'STR', 'CS']" />
    <div class="ttod-grid" data-testid="kit-ttod">
      <TtodCard v-for="card in sampleStats" :key="card.key" :card="card" />
    </div>
    <ResultsTable
      :drivers="sampleDrivers"
      :runs="sampleRuns"
      :run-groups="new Map([[1, SAMPLE_GROUP]])"
      :starred="sampleStarred"
      :open="sampleOpen"
      label="Sample results"
      @toggle="toggleSample"
      @star="starSample"
    />
  </section>
</template>

<style scoped>
.ui-kit {
  max-width: 60rem;
}
.ui-kit h2 {
  margin-top: var(--space-6);
}
.swatches {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr));
  gap: var(--space-2);
  padding: 0;
  list-style: none;
}
.swatches li,
.spaces li {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.swatch {
  width: var(--tap-target);
  height: var(--tap-target);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
}
.spaces {
  display: grid;
  gap: var(--space-1);
  padding: 0;
  list-style: none;
}
.space-bar {
  height: var(--space-3);
  background: var(--color-accent);
}
.row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
}
.ttod-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
  gap: var(--space-3);
}
.kit-field {
  display: grid;
  gap: var(--space-1);
  font-weight: 600;
}
.kit-radios {
  display: grid;
  padding: 0;
  border: 0;
}
.kit-radios legend {
  font-weight: 600;
}
</style>
