<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Import from RM 2 (phase-09 P9.4): upload an RM 2.x backup, see what is in it and choose where
     each club goes, import, then see how RM 3's results compare with RM 2's. Owner only: it adds
     clubs and users and reads every member's contact details. -->
<script setup>
import { CircleCheck, Download, Import } from '@lucide/vue';
import { computed, ref } from 'vue';
import { ApiError } from '../api/client.js';
import * as rmImportApi from '../api/rmImport.js';
import FileDrop from '../components/FileDrop.vue';
import PageHeader from '../components/PageHeader.vue';
import SelectField from '../components/SelectField.vue';
import { countOf, plural, reasonLabel, seconds, targetOptions } from '../rmImport.js';
import { useClubsStore } from '../stores/clubs.js';

const clubsStore = useClubsStore();

const busy = ref(false);
const error = ref('');
const fileName = ref('');
/** @type {import('vue').Ref<import('../api/rmImport.js').RmPreview | null>} */
const preview = ref(null);
/** Where each RM 2 club goes, by its rm id: 'new', a club id, or 'skip'. */
/** @type {import('vue').Ref<Record<string, string>>} */
const targets = ref({});
const conePenalty = ref('scored');
/** @type {import('vue').Ref<import('../api/rmImport.js').RmImported | null>} */
const done = ref(null);

const options = computed(() => targetOptions(preview.value?.clubs ?? []));
const chosen = computed(() =>
  (preview.value?.preview.clubs ?? []).filter((c) => targets.value[c.rmId] !== 'skip'),
);
// Missing events get a notice of their own: everything else in the list is minor next to them.
const missingEvents = computed(() =>
  preview.value?.preview.warnings.find((w) => w.code === 'missing_events'),
);
const otherWarnings = computed(() =>
  (preview.value?.preview.warnings ?? []).filter((w) => w.code !== 'missing_events'),
);
const conePenaltyEvents = computed(() =>
  chosen.value.reduce((n, c) => n + c.conePenaltyEvents, 0),
);
const coneOptions = [
  { value: 'scored', label: 'Keep the penalty RM 2 scored them with (results stay as they were)' },
  { value: 'setting', label: "Use the event's setting (results are rescored)" },
];

/** @param {File} file */
async function chooseFile(file) {
  busy.value = true;
  error.value = '';
  preview.value = null;
  done.value = null;
  fileName.value = file.name;
  try {
    const res = await rmImportApi.previewRmImport(file);
    preview.value = res;
    targets.value = Object.fromEntries(
      res.preview.clubs.map((c) => [c.rmId, c.importedAs ? String(c.importedAs.id) : 'new']),
    );
    conePenalty.value = 'scored';
  } catch (err) {
    error.value =
      err instanceof ApiError && err.fields?.file
        ? err.fields.file
        : String(err instanceof Error ? err.message : err);
  } finally {
    busy.value = false;
  }
}

async function runImport() {
  const p = preview.value;
  if (!p || chosen.value.length === 0) return;
  busy.value = true;
  error.value = '';
  try {
    done.value = await rmImportApi.applyRmImport({
      token: p.token,
      clubs: chosen.value.map((c) => {
        const t = targets.value[c.rmId];
        return { rmId: c.rmId, target: t === 'new' ? 'new' : Number(t) };
      }),
      conePenalty: conePenalty.value === 'setting' ? 'setting' : 'scored',
    });
    preview.value = null;
    await clubsStore.load({ force: true }).catch(() => {});
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}

function cancel() {
  preview.value = null;
  fileName.value = '';
}
</script>

<template>
  <section class="stack">
    <PageHeader title="Import from RM 2" />
    <p class="muted">
      Bring a club's members, seasons, events and results over from AXti.me RM 2.x. Zip the RM 2
      backup folder (the one with <code>events.json</code> and <code>runs.json</code> in it) and
      choose the zip here. You see what is in it before anything is imported, and a backup of this
      computer is made first. Importing the same backup again updates what it imported before.
    </p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>

    <FileDrop
      label="Choose an RM 2 backup (.zip)…"
      button="Choose an RM 2 backup (.zip)…"
      title="RM 2 backup"
      hint="The zip of an RM 2 backup folder. Nothing is imported until you've checked what's in it."
      accept=".zip,application/zip"
      :disabled="busy"
      @file="chooseFile"
    />
    <p v-if="busy" class="muted" role="status">{{ preview ? 'Importing…' : `Reading ${fileName}…` }}</p>

    <form v-if="preview" class="card stack" data-testid="rm-preview" @submit.prevent="runImport">
      <h2>In {{ fileName }}</h2>
      <p class="muted">
        RM {{ preview.preview.version || '?' }} backup (database {{ preview.preview.dbVersion || '?' }}).
      </p>

      <p v-if="missingEvents" class="alert" role="alert" data-testid="rm-missing-events">
        <strong>{{ missingEvents.count.toLocaleString() }}</strong> · {{ missingEvents.message }}
      </p>

      <div v-if="otherWarnings.length" class="warnings stack" data-testid="rm-warnings">
        <h3>Read this first</h3>
        <ul>
          <li v-for="w in otherWarnings" :key="w.code">
            <strong>{{ w.count.toLocaleString() }}</strong> · {{ w.message }}
          </li>
        </ul>
      </div>

      <div v-for="c in preview.preview.clubs" :key="c.rmId" class="club stack">
        <h3>{{ c.name }}</h3>
        <p>
          {{ c.members.toLocaleString() }} members, {{ plural(c.events, 'event') }}
          <span v-if="c.firstDate">({{ c.firstDate }} to {{ c.lastDate }})</span>,
          {{ c.runs.toLocaleString() }} runs.
        </p>
        <p v-if="c.importedAs" class="muted">
          Imported before into {{ c.importedAs.name }}; importing again updates it.
        </p>
        <p v-if="c.settledEvents > 0" data-testid="rm-settled">
          {{ plural(c.settledEvents, 'event') }} from before {{ preview.preview.settledBefore }}
          {{ c.settledEvents === 1 ? 'keeps' : 'keep' }} the results RM 2 stored.
          {{ c.settledEvents < c.events ? 'The others are scored again from their runs.' : '' }}
        </p>
        <SelectField
          v-model="targets[c.rmId]"
          :label="`Import ${c.name} into`"
          :options="options"
        />
      </div>

      <SelectField
        v-if="conePenaltyEvents > 0"
        v-model="conePenalty"
        label="Cone penalty"
        :hint="`${conePenaltyEvents} events were scored in RM 2 with another cone penalty than their setting.`"
        :options="coneOptions"
      />

      <p class="muted">
        Imported users get no password: give each one a temporary password afterwards.
      </p>
      <div class="row">
        <button class="btn btn-primary" type="submit" :disabled="busy || chosen.length === 0">
          <Import :size="18" aria-hidden="true" /> Import
        </button>
        <button class="btn" type="button" :disabled="busy" @click="cancel">Cancel</button>
      </div>
    </form>

    <div v-if="done" class="card stack" role="status" data-testid="rm-done">
      <h2 class="done-title"><CircleCheck :size="20" aria-hidden="true" /> Imported</h2>
      <ul>
        <li v-for="c in done.clubs" :key="c.rmId">
          <RouterLink :to="`/c/${c.shortName}`">{{ c.name }}</RouterLink>{{ c.created ? ' (new club)' : '' }}:
          {{ countOf(c.counts, 'members').toLocaleString() }} members,
          {{ plural(countOf(c.counts, 'seasons'), 'season') }}, {{ plural(countOf(c.counts, 'events'), 'event') }},
          {{ countOf(c.counts, 'participants').toLocaleString() }} entries,
          {{ countOf(c.counts, 'runs').toLocaleString() }} runs.
        </li>
      </ul>
      <ul v-if="done.warnings.length" class="warnings">
        <li v-for="w in done.warnings" :key="w.code">
          <strong>{{ w.count.toLocaleString() }}</strong> · {{ w.message }}
        </li>
      </ul>

      <h3>Results compared with RM 2</h3>
      <p v-if="done.diff.settled">{{ done.diff.settled }}</p>
      <p v-if="done.diff.events > 0" data-testid="rm-diff">
        {{ done.diff.eventsMatching }} of {{ plural(done.diff.events, 'event') }}
        {{ done.diff.events === 1 ? 'matches' : 'match' }} RM 2 exactly.
        <template v-if="done.diff.changes > 0">
          {{ done.diff.changes.toLocaleString() }} results differ:
        </template>
      </p>
      <ul v-if="done.diff.changes > 0">
        <li v-for="(count, reason) in done.diff.reasons" :key="reason">
          {{ count.toLocaleString() }} · {{ reasonLabel(String(reason)) }}
        </li>
      </ul>
      <table v-if="done.diff.differing.length" class="list">
        <caption class="visually-hidden">Events whose results differ from RM 2</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Event</th>
            <th scope="col">Differences</th>
            <th scope="col">Why</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="e in done.diff.differing" :key="e.eventId">
            <td>{{ e.date }}</td>
            <td>{{ e.name }}</td>
            <td>{{ e.changes }}</td>
            <td>
              {{ e.reasons.map(reasonLabel).join('; ') }}
              <span v-if="e.conePenalty">
                Cone penalty {{ seconds(e.conePenalty.usedMs) }} (setting
                {{ seconds(e.conePenalty.settingMs) }}).
              </span>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-for="s in done.diff.standings" :key="s.seasonYear" class="muted">{{ s.text }}</p>
      <p class="row">
        <a class="btn" :href="rmImportApi.reportUrl(done.report.html)" :download="done.report.html">
          <Download :size="16" aria-hidden="true" /> Full report (web page)
        </a>
        <a class="btn" :href="rmImportApi.reportUrl(done.report.csv)" :download="done.report.csv">
          <Download :size="16" aria-hidden="true" /> Full report (spreadsheet)
        </a>
      </p>

      <h3>Next</h3>
      <ol>
        <li>Give each imported user a temporary password with Reset password on the club's Users page.</li>
        <li>Read the report and check the events it lists.</li>
        <li>
          Delete the old RM 2 backup files once you are happy: they hold passwords and PINs in a
          form anyone can read.
        </li>
      </ol>
      <p v-if="done.backup" class="muted">What was here before is kept as the backup {{ done.backup }}.</p>
    </div>
  </section>
</template>

<style scoped>
.row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.warnings {
  padding: var(--space-3);
  border-radius: var(--radius-1);
  border: var(--border-width) solid var(--color-warn);
}
.done-title {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.club {
  padding-top: var(--space-2);
  border-top: var(--border-width) solid var(--color-border);
}
.list {
  width: 100%;
  border-collapse: collapse;
}
.list th,
.list td {
  padding: var(--space-1) var(--space-2);
  border-bottom: var(--border-width) solid var(--color-border);
  text-align: left;
  vertical-align: top;
}
</style>
