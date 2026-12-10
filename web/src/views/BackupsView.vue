<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Backups (phase-08 P8.5): make one, download it, restore one. Only the install owner, since a
     backup holds every club's data. A restore replaces everything, so it asks for a typed word. -->
<script setup>
import { Download, FileUp, HardDriveDownload, RotateCcw } from '@lucide/vue';
import { computed, nextTick, onMounted, ref } from 'vue';
import * as backupsApi from '../api/backups.js';
import { ApiError } from '../api/client.js';
import * as cloudApi from '../api/cloudBackups.js';
import * as usbApi from '../api/usbBackup.js';
import { CONFIRM_WORD, confirmed, KIND_LABELS, sizeText } from '../backups.js';
import CloudBackupsCard from '../components/CloudBackupsCard.vue';
import EmptyState from '../components/EmptyState.vue';
import FormField from '../components/FormField.vue';
import PageHeader from '../components/PageHeader.vue';
import UsbBackupCard from '../components/UsbBackupCard.vue';
import { useClubsStore } from '../stores/clubs.js';
import { useToastsStore } from '../stores/toasts.js';
import { useUsbBackupStore } from '../stores/usbBackup.js';

const toasts = useToastsStore();
const usb = useUsbBackupStore();
const clubs = useClubsStore();
onMounted(() => clubs.load().catch(() => {}));

/** @type {import('vue').Ref<import('../api/backups.js').Backup[]>} */
const items = ref([]);
const dir = ref('');
const loading = ref(true);
const error = ref('');
const busy = ref(false);

/** What will be restored: a listed backup, a chosen file, a cloud backup (P10.6) or the USB
 * backup on a drive (P12.5, its path). */
/** @type {import('vue').Ref<{ name: string, file: File | null, cloud?: { clubId: number, id: string }, drive?: string, older?: boolean } | null>} */
const pending = ref(null);
const typed = ref('');
const restoreError = ref('');
/** @type {import('vue').Ref<import('../api/backups.js').Restored | null>} */
const done = ref(null);
/** What the restore put back, in words: "the backup made … by AXti.me 3.0" or "the USB backup …". */
const doneWhat = ref('');
/** Raised after a restore, so the drive list loads again. */
const usbGen = ref(0);
/** Raised after a restore, so the cloud cards load again. */
const cloudGen = ref(0);
const canRestore = computed(() => confirmed(typed.value) && !busy.value);

const when = (/** @type {number} */ ms) =>
  new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const res = await backupsApi.listBackups();
    items.value = res.items;
    dir.value = res.dir;
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    loading.value = false;
  }
}
onMounted(load);

async function makeOne() {
  busy.value = true;
  try {
    const { item } = await backupsApi.createBackup();
    toasts.success(`Backup made: ${item.name}`);
    await load();
  } catch (err) {
    toasts.error(err instanceof Error ? err.message : String(err));
  } finally {
    busy.value = false;
  }
}

/**
 * @param {string} name @param {File | null} [file] @param {{ clubId: number, id: string }} [cloud]
 * @param {string} [drive]
 */
function choose(name, file = null, cloud = undefined, drive = undefined) {
  pending.value = { name, file, cloud, drive };
  typed.value = '';
  restoreError.value = '';
  done.value = null;
}

/** @param {{ clubId: number, item: import('../api/cloudBackups.js').CloudBackup }} target */
function chooseCloud({ clubId, item }) {
  const made = new Date(item.createdAt).toLocaleString();
  choose(`the cloud backup ${item.label ? `“${item.label}” ` : ''}from ${made}`, null, {
    clubId,
    id: item.id,
  });
  focusForm();
}

/**
 * @param {import('../api/usbBackup.js').UsbDrive} drive
 * @param {'newer' | 'older' | null} compared With the data here.
 */
function chooseUsb(drive, compared) {
  choose(`the USB backup on ${drive.label}`, null, undefined, drive.path);
  if (pending.value) pending.value.older = compared === 'older';
  focusForm();
}

/** The confirm form is at the top of the page, far above the USB and cloud lists: take the eyes
 * and the keyboard (and a screen reader) there. */
function focusForm() {
  nextTick(() => {
    const form = document.querySelector('form.restore');
    form?.scrollIntoView({ block: 'center' });
    /** @type {HTMLInputElement | null | undefined} */ (form?.querySelector('input'))?.focus({
      preventScroll: true,
    });
  });
}

/** @param {Event} e */
function chooseFile(e) {
  const input = /** @type {HTMLInputElement} */ (e.target);
  const file = input.files?.[0];
  input.value = '';
  if (file) choose(file.name, file);
}

async function restore() {
  const target = pending.value;
  if (!target || !canRestore.value) return;
  busy.value = true;
  restoreError.value = '';
  try {
    if (target.drive) {
      const restored = await usbApi.restoreFromUsb(target.drive);
      // The drive carries on as the live backup, with a fresh copy of the restored data.
      usb.set(restored.status);
      done.value = restored;
      doneWhat.value = `${restored.restored.app}, last written ${new Date(restored.restored.createdAt).toLocaleString()},`;
    } else {
      done.value = target.cloud
        ? await cloudApi.restoreCloudBackup(target.cloud.clubId, target.cloud.id)
        : target.file
          ? await backupsApi.restoreUpload(target.file)
          : await backupsApi.restoreBackup(target.name);
      doneWhat.value = `backup made ${new Date(done.value.restored.createdAt).toLocaleString()} by AXti.me ${done.value.restored.app}`;
    }
    pending.value = null;
    usbGen.value += 1;
    await load().catch(() => {});
    // The restored install may hold other clubs, and the cloud cards depend on which.
    await clubs.load({ force: true }).catch(() => {});
    cloudGen.value += 1;
  } catch (err) {
    restoreError.value =
      err instanceof ApiError && (err.fields?.file || err.fields?.drive)
        ? (err.fields.file ?? err.fields.drive)
        : String(err instanceof Error ? err.message : err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="stack">
    <PageHeader title="Backups" />
    <p class="muted">
      A backup holds every club's events, results, members and course maps. AXti.me makes one each
      day and before every upgrade or restore, and keeps the last 14 of those; the ones you make
      are kept until you delete them from the folder.
    </p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>

    <div class="row">
      <button class="btn btn-primary" type="button" :disabled="busy" @click="makeOne">
        <HardDriveDownload :size="18" aria-hidden="true" /> Make a backup now
      </button>
      <label class="btn file-btn">
        <FileUp :size="18" aria-hidden="true" /> Restore from a file…
        <input class="visually-hidden" type="file" accept=".axtbak" :disabled="busy" @change="chooseFile" />
      </label>
    </div>

    <div v-if="done" class="card stack" role="status" data-testid="restore-done">
      <h2>Restored</h2>
      <p>
        The {{ doneWhat }} is back
        <span v-if="done.restored.clubs.length">({{ done.restored.clubs.map((c) => c.name).join(', ') }})</span>.
      </p>
      <p class="muted">
        What was here before is kept as {{ done.before }}. If the backup's accounts differ from
        today's, sign in again with one of them.
      </p>
      <p><a class="btn" href="/">Open AXti.me</a></p>
    </div>

    <form v-if="pending" class="card stack restore" @submit.prevent="restore">
      <h2>Restore {{ pending.name }}?</h2>
      <p>
        This replaces <strong>everything</strong> on this computer (every club, event, result and
        member) with what is in the backup. What is here now is saved as a backup first.
      </p>
      <p v-if="pending.older" class="alert" data-testid="usb-older">
        This USB backup is older than the data on this computer: changes made here since it was
        last written will be gone (they stay in the backup made first).
      </p>
      <FormField v-model="typed" :label="`Type ${CONFIRM_WORD} to confirm`" autocomplete="off" />
      <p v-if="restoreError" class="alert" role="alert">{{ restoreError }}</p>
      <div class="row">
        <button class="btn btn-danger" type="submit" :disabled="!canRestore">
          <RotateCcw :size="18" aria-hidden="true" /> Restore
        </button>
        <button class="btn" type="button" :disabled="busy" @click="pending = null">Cancel</button>
      </div>
    </form>

    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="items.length === 0 && !error" title="No backups yet" />
    <table v-else-if="items.length > 0" class="list" data-testid="backups">
      <caption class="visually-hidden">Backups on this computer</caption>
      <thead>
        <tr>
          <th scope="col">Made</th>
          <th scope="col">Kind</th>
          <th scope="col">Size</th>
          <th scope="col"><span class="visually-hidden">Actions</span></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="b in items" :key="b.name">
          <td>{{ when(b.createdAt) }}</td>
          <td>{{ KIND_LABELS[b.kind] }}</td>
          <td>{{ sizeText(b.bytes) }}</td>
          <td class="actions">
            <a class="btn" :href="backupsApi.backupUrl(b.name)" :download="b.name">
              <Download :size="16" aria-hidden="true" /> Download<span class="visually-hidden"> {{ b.name }}</span>
            </a>
            <button class="btn" type="button" :disabled="busy" @click="choose(b.name)">
              Restore<span class="visually-hidden"> {{ b.name }}</span>
            </button>
          </td>
        </tr>
      </tbody>
    </table>
    <p v-if="dir" class="muted small">Kept in {{ dir }}. Copy them to a USB stick now and then.</p>

    <UsbBackupCard :reload="usbGen" :page-busy="busy" @restore="chooseUsb" />

    <section class="stack" aria-labelledby="cloud-title">
      <h2 id="cloud-title">Cloud backups on live.axti.me</h2>
      <p class="muted">
        A club with its key saved can keep backups online too, and restore one here, for example
        onto a new laptop. Only the data goes up, never the program.
      </p>
      <div class="cloud-grid">
        <CloudBackupsCard
          v-for="c in clubs.items"
          :key="`${c.id}-${cloudGen}`"
          :club="c"
          :busy="busy"
          @restore="chooseCloud"
          @sent="load"
        />
      </div>
    </section>
  </section>
</template>

<style scoped>
.row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.file-btn {
  cursor: pointer;
}
.restore {
  max-width: 40rem;
  border-color: var(--color-danger);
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
  vertical-align: middle;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  justify-content: flex-end;
}
.small {
  font-size: var(--font-size-1);
}
.cloud-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 24rem), 1fr));
  gap: var(--space-3);
}
</style>
