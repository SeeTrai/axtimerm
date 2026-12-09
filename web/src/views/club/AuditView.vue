<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Audit (phase-04b P4B.8; replaces rm's audit page and audit report): who changed what in this
     event, newest first, and a printable run report (every finished run with its time and
     result) to post or keep with the event's paperwork. -->
<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import * as eventsApi from '../../api/events.js';
import * as participantsApi from '../../api/participants.js';
import * as timingApi from '../../api/timing.js';
import EmptyState from '../../components/EmptyState.vue';
import PageHeader from '../../components/PageHeader.vue';
import { formatEventDate } from '../../eventForm.js';
import { auditLabel, pageOffset, resultText } from '../../runPages.js';
import { useClubsStore } from '../../stores/clubs.js';
import { formatMs } from '../../timeKeeper.js';

/** @typedef {import('../../runPages.js').ListRun} ListRun */

const PAGE = 100;

const route = useRoute();
const router = useRouter();
const clubs = useClubsStore();
const club = computed(() => clubs.byShort(String(route.params.clubShort)));
const loading = ref(true);
const error = ref('');
/** @type {import('vue').Ref<import('../../api/events.js').Event | null>} */
const event = ref(null);
/** @type {import('vue').Ref<(import('../../api/timing.js').AuditEntry & { detailText: string })[]>} */
const entries = ref([]);
const total = ref(0);
const page = ref(0);
/** @type {import('vue').Ref<ListRun[]>} */
const reportRuns = ref([]);
const drivers = ref(/** @type {Map<number, any>} */ (new Map()));
let loadCount = 0;

// The report is its own view of the page, kept in the address so it can be reopened and printed.
const report = computed(() => route.query.view === 'report');
const base = computed(() => `/c/${route.params.clubShort}/events/${route.params.id}`);
const pages = computed(() => Math.max(1, Math.ceil(total.value / PAGE)));

async function readLog() {
  const current = event.value;
  if (!current) return;
  const mine = loadCount;
  // Ask for the total first: the log is oldest first, and page 0 is its newest entries.
  const first = await timingApi.listAudit(current.id, { limit: 1, offset: 0 });
  const offset = pageOffset(first.total, PAGE, page.value);
  const limit = Math.min(PAGE, first.total - PAGE * page.value);
  const got =
    limit > 0
      ? await timingApi.listAudit(current.id, { limit, offset })
      : { items: [], total: first.total };
  if (mine !== loadCount) return;
  total.value = got.total;
  entries.value = [...got.items]
    .reverse()
    .map((a) => ({ ...a, detailText: JSON.stringify(a.detail, null, 1) }));
}

async function readReport() {
  const current = event.value;
  if (!current) return;
  const mine = loadCount;
  // By id: a run that finishes while the report loads can shift the pages and come twice.
  /** @type {Map<number, ListRun>} */
  const byId = new Map();
  let offset = 0;
  let count = Number.POSITIVE_INFINITY;
  while (offset < count) {
    const got = await timingApi.listRuns(current.id, { status: 'F', offset });
    count = got.total;
    offset += got.items.length;
    for (const r of got.items) byId.set(r.id, /** @type {ListRun} */ (r));
    if (got.items.length === 0) break;
  }
  const all = [...byId.values()].sort((a, b) => a.runNumber - b.runNumber);
  const { items } = await participantsApi.listParticipants(current.id);
  if (mine !== loadCount) return;
  drivers.value = new Map(items.map((p) => [p.id, p]));
  reportRuns.value = all;
}

async function load() {
  const mine = ++loadCount;
  loading.value = true;
  error.value = '';
  try {
    await clubs.load();
    if (event.value?.id !== Number(route.params.id)) {
      event.value = null;
      const { event: got } = await eventsApi.getEvent(Number(route.params.id));
      if (mine !== loadCount || got.clubId !== club.value?.id) return;
      event.value = got;
    }
    await (report.value ? readReport() : readLog());
  } catch (err) {
    if (mine === loadCount) error.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (mine === loadCount) loading.value = false;
  }
}

onMounted(load);
watch(() => [route.params.id, route.query.view], load);
watch(page, load);

/** @param {boolean} on */
const showReport = (on) => router.replace({ query: on ? { view: 'report' } : {} });
const print = () => window.print();
</script>

<template>
  <section class="stack">
    <div class="no-print stack">
      <p v-if="club && event"><RouterLink :to="base">← {{ event.name }}</RouterLink></p>
      <p v-if="error" class="alert" role="alert">{{ error }}</p>
    </div>
    <p v-if="loading && !event" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else-if="!report">
      <PageHeader title="Audit log" description="Who changed what in this event, newest first.">
        <template #actions>
          <button class="btn" type="button" @click="showReport(true)">Printable run report</button>
        </template>
      </PageHeader>
      <div class="card table-card">
        <table class="log" data-testid="audit-log">
          <thead>
            <tr>
              <th scope="col">At</th>
              <th scope="col">Who</th>
              <th scope="col">What</th>
              <th scope="col">Details</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="a in entries" :key="a.id">
              <td class="num at">{{ new Date(a.at).toLocaleString() }}</td>
              <td>{{ a.actor ?? 'system' }}</td>
              <td>{{ auditLabel(a.action) }}</td>
              <td>
                <details v-if="a.detail !== null">
                  <summary>Show</summary>
                  <pre>{{ a.detailText }}</pre>
                </details>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="entries.length === 0 && !loading" class="muted">Nothing recorded yet.</p>
      <div v-if="pages > 1" class="pager">
        <button class="btn" type="button" :disabled="page === 0 || loading" @click="page--">Newer</button>
        <span class="muted">Page {{ page + 1 }} of {{ pages }}</span>
        <button class="btn" type="button" :disabled="page >= pages - 1 || loading" @click="page++">Older</button>
      </div>
    </template>

    <template v-else>
      <div class="no-print form-actions">
        <button class="btn" type="button" @click="showReport(false)">Back to the audit log</button>
        <button class="btn btn-primary" type="button" :disabled="loading" @click="print">Print</button>
      </div>
      <div class="report">
        <header class="report-head">
          <h1>Run report</h1>
          <div>
            <div>{{ event.name }}</div>
            <div>{{ formatEventDate(event.date) }}</div>
            <div v-if="event.locationName">{{ event.locationName }}</div>
          </div>
        </header>
        <table class="print-table" data-testid="run-report">
          <thead>
            <tr>
              <th scope="col">Run</th>
              <th scope="col">Car</th>
              <th scope="col">Class</th>
              <th scope="col" class="num">Time</th>
              <th scope="col">Result</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in reportRuns" :key="r.id">
              <td>{{ r.runNumber }}</td>
              <td>{{ drivers.get(r.participantId)?.carNumber ?? '?' }}</td>
              <td>{{ drivers.get(r.participantId)?.className }}</td>
              <td class="num">{{ formatMs(r.rawMs) }}</td>
              <td>{{ resultText(r) }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="!loading && reportRuns.length === 0" class="muted">No runs finished yet.</p>
        <p class="muted small">Printed {{ new Date().toLocaleString() }}</p>
      </div>
    </template>
  </section>
</template>

<style scoped>
/* UI redesign step 15: the log is a card whose header row stays in view while the page scrolls.
   Nothing around it scrolls sideways, which would pin the header to that box instead; long details
   wrap instead (above phone size). */
.table-card {
  padding: 0;
}
.log thead th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--color-surface);
  color: var(--color-text-muted);
  font-size: var(--font-size-1);
  font-weight: 600;
  box-shadow: inset 0 calc(-1 * var(--border-width)) 0 var(--color-border);
}
.log tbody tr:last-child > * {
  border-bottom: 0;
}
.log tbody tr:hover > * {
  background: var(--color-surface-2);
}
.log .at {
  width: 1%;
  text-align: left;
}
.log td:last-child {
  width: 50%;
}
/* A phone is too narrow for four columns: rows keep one line and the card scrolls sideways there, and the header row
   then stays at the top of the card instead of the window. */
@media (max-width: 39.99rem) {
  .table-card {
    overflow-x: auto;
  }
  .log {
    width: max-content;
    min-width: 100%;
  }
  .log th,
  .log td {
    white-space: nowrap;
  }
  .log pre {
    width: 20rem;
  }
}
.log,
.print-table {
  width: 100%;
  border-collapse: collapse;
}
.log th,
.log td,
.print-table th,
.print-table td {
  padding: var(--space-1) var(--space-2);
  border-bottom: var(--border-width) solid var(--color-border);
  text-align: left;
  vertical-align: top;
}
.num {
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
pre {
  margin: 0;
  font-size: var(--font-size-1);
  white-space: pre-wrap;
  word-break: break-word;
}
.pager {
  display: flex;
  gap: var(--space-2);
  align-items: center;
}
.report-head {
  display: flex;
  justify-content: space-between;
  gap: var(--space-2);
  text-align: right;
}
.report-head h1 {
  margin: 0;
  text-align: left;
}
@media print {
  .no-print {
    display: none;
  }
}
</style>
