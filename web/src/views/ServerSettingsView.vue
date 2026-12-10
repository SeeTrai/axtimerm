<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Server settings: where this computer keeps AXti.me's data, the version and how it runs, and
     "Check for updates". The check asks GitHub only when pressed and copes with no internet; a
     download is checked against the release's SHA256SUMS and never installed here: the page shows
     this computer's steps (docs/upgrading.md) to run when no event is on. -->
<script setup>
import {
  CircleAlert,
  CircleCheck,
  Download,
  ExternalLink,
  RefreshCw,
  Trash2,
  TriangleAlert,
} from '@lucide/vue';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import * as serverApi from '../api/server.js';
import PageHeader from '../components/PageHeader.vue';
import {
  computerText,
  isPrerelease,
  megabytes,
  percent,
  runsText,
} from '../serverSettings.js';
import { SOURCE_URL } from '../source.js';
import { useAuthStore } from '../stores/auth.js';

const auth = useAuthStore();
const GUIDE_URL = `${SOURCE_URL}/blob/main/docs/upgrading.md`;

/** @type {import('vue').Ref<import('../api/server.js').ServerInfo | null>} */
const info = ref(null);
const error = ref('');
const includePrereleases = ref(false);
const checking = ref(false);
/** @type {import('vue').Ref<import('../api/server.js').UpdateCheck | null>} */
const check = ref(null);
/** @type {import('vue').Ref<import('../api/server.js').DownloadState | null>} */
const download = ref(null);
/** @type {import('vue').Ref<import('../api/server.js').UpgradeStep[]>} */
const steps = ref([]);
const downloadError = ref('');
const busy = ref(false);
/** @type {ReturnType<typeof setTimeout> | undefined} */
let poll;

const found = computed(() => (check.value?.ok ? check.value : null));
const eventsNow = computed(() => info.value?.eventsNow ?? []);
const canDownload = computed(
  () =>
    !!found.value?.updateAvailable &&
    !!found.value.asset &&
    !!info.value?.install.packaged &&
    download.value?.state !== 'downloading' &&
    !(download.value?.state === 'ready' && download.value.version === found.value.latest?.version),
);

/** @param {string | null} iso */
const day = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '');

/** @param {unknown} err */
const message = (err) => (err instanceof Error ? err.message : String(err));

onMounted(async () => {
  try {
    info.value = await serverApi.fetchServerInfo();
    includePrereleases.value = isPrerelease(info.value.version);
    await refreshDownload();
  } catch (err) {
    error.value = message(err);
  }
});
onBeforeUnmount(() => clearTimeout(poll));

async function refreshDownload() {
  clearTimeout(poll);
  const res = await serverApi.fetchDownload();
  download.value = res.download;
  steps.value = res.steps;
  if (res.download.state === 'downloading') {
    poll = setTimeout(() => refreshDownload().catch((err) => (downloadError.value = message(err))), 1000);
  }
}

async function runCheck() {
  checking.value = true;
  try {
    check.value = await serverApi.checkForUpdates(includePrereleases.value);
  } catch (err) {
    check.value = { ok: false, problem: message(err) };
  } finally {
    checking.value = false;
  }
}

async function startDownload() {
  const version = found.value?.latest?.version;
  if (!version) return;
  busy.value = true;
  downloadError.value = '';
  try {
    download.value = (await serverApi.startDownload(version)).download;
    steps.value = [];
    await refreshDownload();
  } catch (err) {
    downloadError.value = message(err);
  } finally {
    busy.value = false;
  }
}

async function removeDownload() {
  busy.value = true;
  downloadError.value = '';
  try {
    download.value = (await serverApi.removeDownload()).download;
    steps.value = [];
  } catch (err) {
    downloadError.value = message(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="stack">
    <PageHeader title="Server settings" description="This computer, where AXti.me RM runs." />
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-else-if="!info" class="muted">Loading…</p>

    <template v-if="info">
      <div class="card">
        <h2 class="card-title">This computer</h2>
        <dl class="facts" data-testid="server-facts">
          <dt>Version</dt>
          <dd class="mono" data-testid="server-version">{{ info.version }}</dd>
          <dt>Data folder</dt>
          <dd class="mono" data-testid="data-dir">{{ info.dataDir }}</dd>
          <dt>Computer</dt>
          <dd>{{ computerText(info.install) }}</dd>
          <dt>Runs</dt>
          <dd>{{ runsText(info.install) }}</dd>
          <dt>Node.js</dt>
          <dd class="mono">{{ info.node }}</dd>
        </dl>
        <p class="muted small">
          The data folder holds the database, backups, logs and settings. Upgrading the program
          never touches it.
        </p>
      </div>

      <section class="card stack" aria-labelledby="updates-title" data-testid="updates">
        <h2 id="updates-title" class="card-title">Updates</h2>
        <p v-if="!info.updates.enabled" class="muted">
          Checking for updates is turned off on this computer. See the
          <a :href="info.updates.releasesUrl" rel="noopener" target="_blank">Releases page</a>
          from any device with internet.
        </p>
        <template v-else>
          <p class="warn-note" role="note">
            <TriangleAlert :size="18" aria-hidden="true" />
            <span>
              <strong>Never upgrade on race day</strong>, or the night before. Upgrade early in the
              week after an event, so there is time to try it and to go back if something is wrong.
            </span>
          </p>
          <p v-if="eventsNow.length" class="alert" role="alert" data-testid="race-day">
            {{ eventsNow.map((e) => e.name).join(', ') }}
            {{ eventsNow.length === 1 ? 'is' : 'are' }} on today. Wait until the event is over.
          </p>

          <div class="row">
            <label class="check">
              <input v-model="includePrereleases" type="checkbox" @change="check = null" />
              Include test versions (pre-releases)
            </label>
            <button
              class="btn btn-primary"
              type="button"
              :disabled="checking"
              data-testid="check-updates"
              @click="runCheck"
            >
              <RefreshCw :size="18" aria-hidden="true" />
              {{ checking ? 'Checking…' : 'Check for updates' }}
            </button>
          </div>
          <p class="muted small">
            Asks GitHub for the latest release. Needs the internet; nothing else is sent.
          </p>

          <div aria-live="polite">
            <p v-if="check && !check.ok" class="status status-bad" data-testid="check-problem">
              <CircleAlert :size="18" aria-hidden="true" /> {{ check.problem }}
            </p>
            <p v-else-if="found && !found.updateAvailable" class="status status-ok" data-testid="up-to-date">
              <CircleCheck :size="18" aria-hidden="true" />
              <span>
                You have the latest version ({{ found.current }}).
                <template v-if="!found.latest">No release has been published yet.</template>
              </span>
            </p>
            <div v-else-if="found?.latest" class="stack" data-testid="update-found">
              <p class="status status-ok">
                <CircleCheck :size="18" aria-hidden="true" />
                <span>
                  <strong>{{ found.latest.version }}</strong> is available{{
                    found.latest.prerelease ? ' (a test version)' : ''
                  }}. You have {{ found.current }}.
                </span>
              </p>
              <h3>What's new</h3>
              <p class="muted small">Read the notes of every version since yours before upgrading.</p>
              <details
                v-for="(r, i) in found.newer"
                :key="r.version"
                class="notes"
                :open="i === 0"
              >
                <summary>
                  {{ r.name }}
                  <span class="muted small">{{ day(r.publishedAt) }}</span>
                </summary>
                <pre class="notes-text">{{ r.notes || 'No notes.' }}</pre>
                <a v-if="r.url" :href="r.url" rel="noopener" target="_blank">
                  On GitHub <ExternalLink :size="14" aria-hidden="true" />
                </a>
              </details>

              <template v-if="!info.install.packaged">
                <h3>How to update</h3>
                <ol class="steps">
                  <li v-for="(s, i) in found.sourceSteps" :key="i">
                    <p>{{ s.text }}</p>
                    <pre v-if="s.commands" class="command">{{ s.commands.join('\n') }}</pre>
                  </li>
                </ol>
              </template>
              <p v-else-if="!found.asset" class="muted">
                This release has no download for this computer. See the
                <a :href="found.latest.url || info.updates.releasesUrl" rel="noopener" target="_blank">release page</a>.
              </p>
              <div v-else class="row">
                <button
                  class="btn btn-primary"
                  type="button"
                  :disabled="!canDownload || busy"
                  data-testid="download-update"
                  @click="startDownload"
                >
                  <Download :size="18" aria-hidden="true" />
                  Download {{ found.latest.version }} ({{ megabytes(found.asset.size) }})
                </button>
                <span class="muted small">Into the data folder. Nothing is installed.</span>
              </div>
            </div>
          </div>

          <p v-if="downloadError" class="alert" role="alert">{{ downloadError }}</p>

          <div v-if="download && download.state !== 'idle'" class="stack" aria-live="polite">
            <template v-if="download.state === 'downloading'">
              <label for="update-progress">
                Downloading {{ download.version }}… {{ percent(download) }}%
              </label>
              <progress id="update-progress" :value="download.received" :max="download.total" />
              <div>
                <button class="btn" type="button" :disabled="busy" @click="removeDownload">Cancel</button>
              </div>
            </template>
            <template v-else-if="download.state === 'failed'">
              <p class="alert" role="alert" data-testid="download-failed">{{ download.problem }}</p>
            </template>
            <template v-else-if="download.state === 'ready'">
              <p class="status status-ok" data-testid="download-ready">
                <CircleCheck :size="18" aria-hidden="true" />
                <span>
                  {{ download.version }} is downloaded and matches its checksum:
                  <span class="mono">{{ download.file }}</span>
                </span>
              </p>
              <h3>Next steps on this computer</h3>
              <p class="muted small">
                Do these at this computer (or over SSH), when no event is on. AXti.me stops for a
                minute while the new version starts, and upgrades the database after making a
                "Before an upgrade" backup.
              </p>
              <ol class="steps" data-testid="upgrade-steps">
                <li>
                  <p>
                    Make a backup and copy it to another computer or a USB stick:
                    <RouterLink v-if="auth.can('backups.manage')" to="/backups">Backups</RouterLink>
                    <template v-else>ask the owner of this computer, on the Backups page.</template>
                  </p>
                </li>
                <li v-for="(s, i) in steps" :key="i">
                  <p>{{ s.text }}</p>
                  <pre v-if="s.commands" class="command" :data-shell="s.shell">{{ s.commands.join('\n') }}</pre>
                </li>
                <li>
                  <p>
                    Open AXti.me, check the About page shows the new version, and look at an event
                    or two.
                  </p>
                </li>
              </ol>
              <p class="muted small">
                Something wrong? See
                <a :href="`${GUIDE_URL}#going-back-to-the-old-version`" rel="noopener" target="_blank"
                  >going back to the old version</a
                >
                and the full
                <a :href="GUIDE_URL" rel="noopener" target="_blank">upgrading guide</a>.
              </p>
            </template>
            <div v-if="download.state !== 'downloading'">
              <button class="btn" type="button" :disabled="busy" @click="removeDownload">
                <Trash2 :size="16" aria-hidden="true" /> Delete the download
              </button>
            </div>
          </div>
        </template>
      </section>
    </template>
  </section>
</template>

<style scoped>
.card-title {
  font-size: var(--font-size-3);
  margin-bottom: var(--space-3);
}
.facts {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: var(--space-2) var(--space-4);
}
.facts dt {
  color: var(--color-text-muted);
}
.facts dd {
  margin: 0;
  overflow-wrap: anywhere;
}
.row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
}
.small {
  font-size: var(--font-size-1);
}
.facts + .small {
  margin-top: var(--space-3);
}
.status {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  overflow-wrap: anywhere;
}
.status-ok {
  color: var(--color-ok);
}
.status-bad {
  color: var(--color-danger);
}
.warn-note {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  padding: var(--space-3);
  border-radius: var(--radius-1);
  background: var(--color-warn-soft);
  border: var(--border-width) solid var(--color-warn);
}
.notes {
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  padding: var(--space-2) var(--space-3);
}
.notes summary {
  cursor: pointer;
  font-weight: 600;
}
.notes-text,
.command {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-family: var(--font-mono);
  font-size: var(--font-size-1);
  margin: var(--space-2) 0;
}
.command {
  padding: var(--space-2) var(--space-3);
  background: var(--color-surface-2);
  border-radius: var(--radius-1);
  user-select: all;
}
.steps {
  display: grid;
  gap: var(--space-3);
  padding-left: var(--space-5);
}
progress {
  width: 100%;
  max-width: 30rem;
}
</style>
