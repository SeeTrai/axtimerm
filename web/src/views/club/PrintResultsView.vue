<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!--
  Printable results (phase 6, P6.6; replaces rm's report_event_results and /reports/full). Public:
  the same results the live page shows, laid out for paper: TTOD, class results with every run,
  best, gap to first and to the driver ahead, then PAX and overall. Volunteers with
  results.publish also get the exports (CSV and a self-contained HTML file) here.
-->
<script setup>
import { Download, Printer } from '@lucide/vue';
import { computed } from 'vue';
import { exportUrls } from '../../api/events.js';
import EmptyState from '../../components/EmptyState.vue';
import { useAllRuns } from '../../composables/useAllRuns.js';
import { useEventPage } from '../../composables/useEventPage.js';
import { useEventResults } from '../../composables/useEventResults.js';
import {
  bestRunId,
  bestText,
  classGroups,
  gapText,
  overallOrder,
  paxOrder,
  runsByDriver,
  runTimeText,
  statCards,
} from '../../results.js';
import { useAuthStore } from '../../stores/auth.js';

const auth = useAuthStore();
const { club, event, eventId, loading, error, showError } = useEventPage();
const { items, stats, loaded } = useEventResults(eventId, { onError: showError });
const { runs, complete } = useAllRuns(eventId, { onError: showError });
/** The sheet and the Print button wait for the results and every run (not just the recent ones). */
const ready = computed(() => loaded.value && complete.value);

const groups = computed(() => classGroups(items.value));
const pax = computed(() => paxOrder(items.value).filter((p) => p.rankPax > 0));
const overall = computed(() => overallOrder(items.value));
const driverRuns = computed(() => runsByDriver(/** @type {any} */ (runs.value)));
const cards = computed(() => statCards(stats.value, items.value));
const canExport = computed(() =>
  event.value
    ? auth.can('results.publish', { clubId: event.value.clubId, eventId: event.value.id })
    : false,
);
const urls = computed(() => (event.value ? exportUrls(event.value.id) : null));
/** @param {{ carNumber: string, firstName: string, lastName: string }} p */
const who = (p) => `${p.firstName} ${p.lastName}`;
const print = () => window.print();
</script>

<template>
  <section class="stack print-results">
    <p v-if="club && event" class="no-print"><RouterLink :to="`/c/${club.shortName}/events/${event.id}`">← {{ event.name }}</RouterLink></p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />

    <template v-else>
      <div class="head">
        <div>
          <h1>{{ event.name }}</h1>
          <p class="muted">{{ [club?.name, event.date, event.locationName].filter(Boolean).join(' · ') }}</p>
        </div>
        <button class="btn btn-primary no-print" type="button" :disabled="!ready" @click="print"><Printer :size="18" aria-hidden="true" /> Print</button>
      </div>

      <section v-if="canExport && urls" class="card no-print stack" aria-labelledby="exports-title" data-testid="exports">
        <h2 id="exports-title">Exports</h2>
        <p class="muted small">CSV files open in any spreadsheet. The results CSV has member numbers, so share it only with the club. The HTML file is the public results sheet, ready to email or put on the club’s website.</p>
        <ul class="exports">
          <li><a :href="urls.resultsCsv('overall', 'combined')" download><Download :size="16" aria-hidden="true" /> Results CSV (overall order)</a></li>
          <li><a :href="urls.resultsCsv('class', 'combined')" download><Download :size="16" aria-hidden="true" /> Results CSV (class order)</a></li>
          <li><a :href="urls.resultsCsv('pax', 'combined')" download><Download :size="16" aria-hidden="true" /> Results CSV (PAX order)</a></li>
          <li><a :href="urls.resultsCsv('overall', 'separate')" download><Download :size="16" aria-hidden="true" /> Results CSV with a separate penalty column</a></li>
          <template v-if="event.multiDayId !== null && event.dayNumber > 1">
            <li><a :href="urls.resultsCsv('combined-overall', 'combined')" download data-testid="combined-csv"><Download :size="16" aria-hidden="true" /> Combined results CSV (all days, overall order)</a></li>
            <li><a :href="urls.resultsCsv('combined-class', 'combined')" download><Download :size="16" aria-hidden="true" /> Combined results CSV (all days, class order)</a></li>
            <li><a :href="urls.resultsCsv('combined-pax', 'combined')" download><Download :size="16" aria-hidden="true" /> Combined results CSV (all days, PAX order)</a></li>
          </template>
          <li><a :href="urls.runsCsv" download><Download :size="16" aria-hidden="true" /> All runs CSV</a></li>
          <li><a :href="urls.html" download><Download :size="16" aria-hidden="true" /> HTML results page</a></li>
        </ul>
      </section>

      <p v-if="!ready" class="muted">Loading results…</p>
      <template v-else>
        <ul v-if="cards.length > 0" class="ttod" data-testid="print-ttod">
          <li v-for="c in cards" :key="c.key"><strong>{{ c.label }}:</strong> #{{ c.driver?.carNumber }} {{ c.driver ? who(c.driver) : '' }} {{ c.text }}</li>
        </ul>

        <h2>Class results</h2>
        <section v-for="g in groups" :key="g.key" class="group">
          <h3>{{ g.label }}<span v-if="g.usesPax" class="muted small"> (PAX times)</span></h3>
          <table class="sheet" :data-class="g.key">
            <thead>
              <tr>
                <th scope="col" class="num">Place</th>
                <th scope="col">Car</th>
                <th scope="col">Driver</th>
                <th scope="col">Runs</th>
                <th scope="col" class="num">Best</th>
                <th scope="col" class="num">Diff</th>
                <th scope="col" class="num">Diff prev.</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="p in g.drivers" :key="p.id">
                <td class="num">{{ p.rankClass || '—' }}</td>
                <td>#{{ p.carNumber }}</td>
                <td>{{ who(p) }}<span v-if="g.usesPax" class="muted small"> {{ p.className }}</span></td>
                <td class="runs">
                  <span
                    v-for="r in driverRuns.get(p.id) ?? []"
                    :key="r.id"
                    :class="{ best: r.id === bestRunId(driverRuns.get(p.id) ?? [], p.bestMs) }"
                  >{{ runTimeText(r) }}</span>
                </td>
                <td class="num">{{ bestText(g.usesPax ? p.bestPaxMs : p.bestMs) }}</td>
                <td class="num">{{ gapText(p.diffClassMs) }}</td>
                <td class="num">{{ gapText(p.diffPrevClassMs) }}</td>
              </tr>
            </tbody>
          </table>
        </section>

        <h2 class="page-break">PAX</h2>
        <table class="sheet" data-testid="print-pax">
          <thead>
            <tr><th scope="col" class="num">Place</th><th scope="col">Car</th><th scope="col">Driver</th><th scope="col">Class</th><th scope="col" class="num">PAX time</th><th scope="col" class="num">Diff</th></tr>
          </thead>
          <tbody>
            <tr v-for="p in pax" :key="p.id">
              <td class="num">{{ p.rankPax }}</td><td>#{{ p.carNumber }}</td><td>{{ who(p) }}</td><td>{{ p.className }}</td>
              <td class="num">{{ bestText(p.bestPaxMs) }}</td><td class="num">{{ gapText(p.diffPaxMs) }}</td>
            </tr>
          </tbody>
        </table>

        <h2 class="page-break">Overall</h2>
        <table class="sheet" data-testid="print-overall">
          <thead>
            <tr><th scope="col" class="num">Place</th><th scope="col">Car</th><th scope="col">Driver</th><th scope="col">Class</th><th scope="col" class="num">Best</th><th scope="col" class="num">Diff</th></tr>
          </thead>
          <tbody>
            <tr v-for="p in overall" :key="p.id">
              <td class="num">{{ p.rankOverall || '—' }}</td><td>#{{ p.carNumber }}</td><td>{{ who(p) }}</td><td>{{ p.className }}</td>
              <td class="num">{{ bestText(p.bestMs) }}</td><td class="num">{{ gapText(p.diffOverallMs) }}</td>
            </tr>
          </tbody>
        </table>
      </template>
    </template>
  </section>
</template>

<style scoped>
.head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: var(--space-2);
}
.head h1,
.head p {
  margin: 0;
}
.exports {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}
.ttod {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-4);
  padding: 0;
  list-style: none;
}
.group h3 {
  margin-bottom: var(--space-1);
}
.sheet {
  width: 100%;
  border-collapse: collapse;
}
.sheet th,
.sheet td {
  padding: var(--space-1) var(--space-2);
  border-bottom: var(--border-width) solid var(--color-border);
  text-align: left;
  vertical-align: top;
}
.sheet .num {
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.runs span {
  display: inline-block;
  margin-right: var(--space-2);
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.runs .best {
  font-weight: bold;
  text-decoration: underline;
}
@media print {
  .no-print {
    display: none;
  }
  .page-break {
    break-before: page;
  }
  .sheet tr {
    break-inside: avoid;
  }
  h2,
  h3 {
    break-after: avoid;
  }
}
</style>
