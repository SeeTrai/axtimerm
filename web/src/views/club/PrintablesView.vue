<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Event printables (phase-03 P3.8): car labels, the registration sheet, the check-in list and the
     worker assignment sheet. Pick one, then print; only the sheet itself goes to the printer.
     `?kind=labels&entry=<id>&auto=1` prints one driver's label straight away ("Save & print label"),
     as rm's label page did. Labels carry the entry's QR code (issue #157) for the Car Queuer and
     check-in scanners, unless turned off. -->
<script setup>
import { Printer } from '@lucide/vue';
import { computed, nextTick, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import EmptyState from '../../components/EmptyState.vue';
import EntryQr from '../../components/EntryQr.vue';
import PageHeader from '../../components/PageHeader.vue';
import SelectField from '../../components/SelectField.vue';
import { useEventEntries } from '../../composables/useEventEntries.js';
import { formatEventDate } from '../../eventForm.js';
import { labelLines, PRINTABLES, pages, sortForPrint } from '../../printables.js';
import { entryCarText } from '../../registration.js';
import { stationBoard } from '../../workers.js';

const route = useRoute();
const router = useRouter();
const { club, event, items, workers, stations, loading, error } = useEventEntries({
  withWorkers: true,
});

// The choices live in the address, so a printed page can be reopened or bookmarked.
/** @param {string} key @param {string} fallback */
const fromQuery = (key, fallback) => (typeof route.query[key] === 'string' ? String(route.query[key]) : fallback);
const kind = ref(fromQuery('kind', 'labels'));
const sort = ref(fromQuery('sort', 'number'));
const which = ref(fromQuery('which', 'all'));
const layout = ref(fromQuery('layout', 'sheet'));
const session = ref(fromQuery('session', '1'));
const qr = ref(fromQuery('qr', 'on'));
const entryId = computed(() => (route.query.entry ? Number(route.query.entry) : null));
// The router reuses this page when only the query changes (the "All labels" link, Back), so the
// choices follow the address too; otherwise the page and its bookmark could disagree.
watch(
  () => route.query,
  () => {
    kind.value = fromQuery('kind', 'labels');
    sort.value = fromQuery('sort', 'number');
    which.value = fromQuery('which', 'all');
    layout.value = fromQuery('layout', 'sheet');
    session.value = fromQuery('session', '1');
    qr.value = fromQuery('qr', 'on');
  },
);
watch([kind, sort, which, layout, session, qr], () => {
  router.replace({
    query: {
      ...route.query,
      kind: kind.value,
      sort: sort.value,
      which: which.value,
      layout: layout.value,
      session: session.value,
      qr: qr.value,
    },
  });
});

const kindOptions = PRINTABLES.map((p) => ({ ...p }));
const sortOptions = [
  { value: 'number', label: 'By car number' },
  { value: 'name', label: 'By name' },
];
const whichOptions = [
  { value: 'all', label: 'Every driver' },
  { value: 'checked-in', label: 'Checked-in drivers' },
  { value: 'not-checked-in', label: 'Drivers not checked in' },
];
const layoutOptions = [
  { value: 'sheet', label: 'Label sheet, 30 per page (3 × 10)' },
  { value: 'single', label: 'One per page (label printer)' },
];
const qrOptions = [
  { value: 'on', label: 'With the entry QR code' },
  { value: 'off', label: 'Text only' },
];
const sessionOptions = computed(() =>
  Array.from({ length: event.value?.sessions ?? 1 }, (_, i) => ({
    value: String(i + 1),
    label: `Session ${i + 1}`,
  })),
);

const dateText = computed(() => (event.value ? formatEventDate(event.value.date) : ''));
const groupById = computed(() => new Map((event.value?.runGroups ?? []).map((g) => [g.id, g])));
/** @param {number | null} id */
const groupName = (id) => (id === null ? '' : (groupById.value.get(id)?.name ?? ''));

const rows = computed(() => {
  let list = items.value;
  if (entryId.value !== null) list = list.filter((p) => p.id === entryId.value);
  else if (which.value === 'checked-in') list = list.filter((p) => p.checkedIn);
  else if (which.value === 'not-checked-in') list = list.filter((p) => !p.checkedIn);
  return sortForPrint(list, sort.value === 'name' ? 'name' : 'number');
});
const labels = computed(() =>
  rows.value.map((p) => ({
    id: p.id,
    code: p.entryCode,
    lines: labelLines(p, { clubShort: club.value?.shortName ?? '', date: dateText.value }),
  })),
);
const labelPages = computed(() =>
  layout.value === 'single' || entryId.value !== null
    ? labels.value.map((l) => [l])
    : pages(labels.value, 30),
);
const board = computed(() =>
  stationBoard(stations.value, workers.value, Number(session.value)).filter(
    (row) => row.workers.length > 0 || stations.value.includes(row.station),
  ),
);

const print = () => window.print();

// "Save & print label": print as soon as the label is on screen.
let printedOnce = false;
watch(
  () => [loading.value, labels.value.length],
  async () => {
    if (printedOnce || route.query.auto !== '1' || loading.value || labels.value.length === 0) {
      return;
    }
    printedOnce = true;
    await nextTick();
    window.print();
  },
);
</script>

<template>
  <section class="stack">
    <div class="no-print stack">
      <p v-if="error" class="alert" role="alert">{{ error }}</p>
    </div>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <PageHeader
        class="no-print"
        title="Printables"
        :back="club ? `/c/${club.shortName}/events/${event.id}` : ''"
        :back-label="event.name"
      />
      <div class="print-layout">
        <aside class="no-print card stack print-options" aria-label="Print options">
          <div class="choices">
            <SelectField v-if="entryId === null" v-model="kind" label="Print" :options="kindOptions" />
            <SelectField v-if="kind !== 'workers'" v-model="sort" label="Order" :options="sortOptions" />
            <SelectField v-if="kind !== 'workers' && entryId === null" v-model="which" label="Drivers" :options="whichOptions" />
            <SelectField v-if="kind === 'labels'" v-model="layout" label="Labels" :options="layoutOptions" />
            <SelectField v-if="kind === 'labels' || entryId !== null" v-model="qr" label="Scanning" :options="qrOptions" />
            <SelectField v-if="kind === 'workers'" v-model="session" label="Session" :options="sessionOptions" />
          </div>
          <p v-if="entryId !== null" class="muted">
            One driver’s label. <RouterLink :to="{ query: { kind: 'labels' } }">All labels</RouterLink>
          </p>
          <div class="form-actions">
            <button class="btn btn-primary" type="button" @click="print">
              <Printer :size="18" aria-hidden="true" /> Print
            </button>
          </div>
          <p class="muted small">Tip: turn off the browser’s headers and footers in the print dialog, and print labels at 100% scale.</p>
        </aside>

        <div class="print-preview">
          <!-- Car labels -->
          <div v-if="kind === 'labels' || entryId !== null" class="labels" data-testid="labels">
            <p v-if="labels.length === 0" class="muted">No drivers to print.</p>
            <div
              v-for="(page, i) in labelPages"
              :key="i"
              class="label-page"
              :class="layout === 'single' || entryId !== null ? 'single' : 'sheet'"
            >
              <div v-for="label in page" :key="label.id" class="label" :class="{ 'with-qr': qr === 'on' }" data-testid="label">
                <EntryQr v-if="qr === 'on'" class="label-qr" :code="label.code" />
                <span class="label-text">
                  <strong>{{ label.lines[0] }}</strong>
                  <span class="big">{{ label.lines[1] }}</span>
                  <span>{{ label.lines[2] }}</span>
                </span>
              </div>
            </div>
          </div>

          <!-- Registration sheet and check-in list -->
          <div v-else-if="kind === 'registration' || kind === 'checkin'" class="sheet-page">
            <header class="sheet-head">
              <h2>{{ kind === 'registration' ? 'Registration' : 'Check-in' }} · {{ event.name }}</h2>
              <p>{{ dateText }} · {{ rows.length }} drivers</p>
            </header>
            <table class="print-table" data-testid="print-table">
              <thead>
                <tr>
                  <th scope="col">Car</th>
                  <th scope="col">Driver</th>
                  <th scope="col">Class</th>
                  <th scope="col">Vehicle</th>
                  <th scope="col">Run group</th>
                  <template v-if="kind === 'registration'">
                    <th scope="col">Paid</th>
                    <th scope="col">Worker role</th>
                  </template>
                  <template v-else>
                    <th scope="col">Checked in</th>
                    <th scope="col">Paid</th>
                    <th scope="col">Tech</th>
                    <th scope="col">Signature</th>
                  </template>
                </tr>
              </thead>
              <tbody>
                <tr v-for="p in rows" :key="p.id">
                  <td class="num">{{ p.carNumber }}</td>
                  <td>{{ p.lastName }}, {{ p.firstName }}</td>
                  <td>{{ p.className }}</td>
                  <td>{{ entryCarText(p) }}</td>
                  <td>{{ groupName(p.runGroupId) }}</td>
                  <template v-if="kind === 'registration'">
                    <td>{{ p.paid ? 'Yes' : '' }}</td>
                    <td>{{ p.workerRole }}</td>
                  </template>
                  <template v-else>
                    <td class="box">{{ p.checkedIn ? '✓' : '' }}</td>
                    <td class="box">{{ p.paid ? '✓' : '' }}</td>
                    <td class="box">{{ p.teched ? '✓' : '' }}</td>
                    <td class="sign" />
                  </template>
                </tr>
              </tbody>
            </table>
          </div>

          <!-- Worker assignments -->
          <div v-else-if="kind === 'workers'" class="sheet-page">
            <header class="sheet-head">
              <h2>Worker assignments · Session {{ session }} · {{ event.name }}</h2>
              <p>{{ dateText }}</p>
            </header>
            <table class="print-table" data-testid="print-table">
              <thead>
                <tr>
                  <th scope="col">Station</th>
                  <th scope="col">Worker</th>
                  <th scope="col">Run group</th>
                  <th scope="col">Here</th>
                </tr>
              </thead>
              <tbody>
                <template v-for="row in board" :key="row.station">
                  <tr v-if="row.workers.length === 0">
                    <th scope="row">{{ row.station }}</th>
                    <td class="sign" />
                    <td />
                    <td class="box" />
                  </tr>
                  <template v-else>
                    <tr v-for="(w, i) in row.workers" :key="w.id">
                      <th scope="row">{{ i === 0 ? row.station : '' }}</th>
                      <td>{{ w.name }}</td>
                      <td>{{ groupName(w.runGroupId) }}</td>
                      <td class="box">{{ w.checkedIn ? '✓' : '' }}</td>
                    </tr>
                  </template>
                </template>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
/* UI redesign step 15: the options in a card, beside the preview on a laptop and above it below
   that; the preview sits on its own sheet. Printing shows only the preview, at the page margins. */
.print-layout {
  display: grid;
  gap: var(--space-4);
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
}
.choices {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
}
.print-preview {
  min-width: 0;
  padding: var(--space-4);
  overflow-x: auto;
  border: var(--border-width) solid var(--color-border-subtle);
  border-radius: var(--radius-2);
  background: var(--color-surface);
}
@media (min-width: 75rem) {
  .print-layout {
    grid-template-columns: minmax(0, 1fr) 18rem;
  }
  .print-options {
    position: sticky;
    top: var(--space-3);
    grid-column: 2;
    grid-row: 1;
  }
  .print-options .choices {
    flex-direction: column;
  }
}
.small {
  font-size: var(--font-size-1);
}
.label-page.sheet {
  display: grid;
  grid-template-columns: repeat(3, 2.625in);
  grid-auto-rows: 1in;
  column-gap: 0.125in;
}
.label {
  display: grid;
  align-content: center;
  padding: 0 0.1in;
  overflow: hidden;
  border: var(--border-width) dashed var(--color-border);
  line-height: 1.2;
  white-space: nowrap;
}
.label-page.single .label {
  min-height: 1.1in;
}
.label-text {
  display: grid;
  min-width: 0;
  overflow: hidden;
}
/* The QR code fills the label's height on the left; the three lines keep the rest. That column
   is narrower, so the name and the club line wrap in smaller type instead of being cut off, and
   class and number stay on one line in big type. */
.label.with-qr {
  grid-template-columns: 0.8in minmax(0, 1fr);
  column-gap: 0.08in;
  align-items: center;
  padding-left: 0.04in;
  white-space: normal;
  line-height: 1.1;
}
.label.with-qr .label-text > :not(.big) {
  display: -webkit-box;
  overflow: hidden;
  font-size: var(--font-size-1);
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
}
.label.with-qr .big {
  white-space: nowrap;
}
.label-qr {
  width: 0.8in;
  height: 0.8in;
}
.label .big {
  font-size: var(--font-size-4);
  font-weight: 700;
}
.sheet-head h2 {
  margin: 0;
}
.print-table {
  width: 100%;
  border-collapse: collapse;
}
.print-table th,
.print-table td {
  padding: var(--space-1) var(--space-2);
  border: var(--border-width) solid var(--color-border);
  text-align: left;
}
.print-table .num {
  font-weight: 700;
}
.print-table .box {
  width: 3.5rem;
  text-align: center;
}
.print-table .sign {
  min-width: 8rem;
}
@page label-sheet {
  size: letter;
  margin: 0.5in 0.1875in 0;
}
@media print {
  .no-print {
    display: none;
  }
  .print-layout {
    display: block;
    margin-top: 0;
  }
  .print-preview {
    padding: 0;
    overflow: visible;
    border: 0;
    background: none;
  }
  .label {
    border-color: transparent;
  }
  .label-page {
    break-after: page;
  }
  .label-page:last-child {
    break-after: auto;
  }
  /* Letter label sheets (the common 3 × 10 layout): 0.5 in top margin, 0.1875 in sides. A named
     page, so the printer margins only change for label sheets. */
  .label-page.sheet {
    page: label-sheet;
  }
  /* The grid must start exactly at the page margins: no gap from the hidden controls above. */
  .labels {
    margin-top: 0;
  }
  .print-table thead {
    display: table-header-group;
  }
  .print-table tr {
    break-inside: avoid;
  }
}
</style>
