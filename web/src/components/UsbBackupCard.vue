<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- USB live backup (phase 12, P12.4): choose a drive, see how it's going, remove it safely or
     turn it off. A drive that holds another computer's backup is only overwritten after asking.
     A drive with a backup on it can be restored from (P12.5): the page asks for RESTORE. -->
<script setup>
import { HardDrive, RefreshCw, RotateCcw, Usb } from '@lucide/vue';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import * as usbApi from '../api/usbBackup.js';
import { sizeText } from '../backups.js';
import { useConfirmStore } from '../stores/confirm.js';
import { useToastsStore } from '../stores/toasts.js';
import { useUsbBackupStore } from '../stores/usbBackup.js';
import {
  BACKUP_FOLDER,
  compareUsbBackup,
  usbBackupText,
  usbStatusText,
  usbWarningText,
} from '../usbBackup.js';

const props = defineProps({
  /** Raise it to look for drives again (after a restore). */
  reload: { type: Number, default: 0 },
  pageBusy: { type: Boolean, default: false },
});
const emit = defineEmits(['restore']);

const usb = useUsbBackupStore();
const toasts = useToastsStore();
const confirm = useConfirmStore();
/** @type {import('vue').Ref<import('../api/usbBackup.js').UsbDrive[]>} */
const drives = ref([]);
/** @type {import('vue').Ref<number | null>} */
const lastChangeAt = ref(null);
const loadingDrives = ref(false);
const busy = ref(false);

const status = computed(() => usb.status);
const on = computed(() => Boolean(status.value?.enabled));
/** Where the drive in use is mounted: its backup folder without the last part. Drives are told
 * apart by where they are mounted, never by name (two sticks can share one). */
const inUsePath = computed(() => {
  const folder = status.value?.enabled ? status.value.folder : null;
  return folder ? folder.slice(0, folder.length - BACKUP_FOLDER.length - 1) : null;
});

async function loadDrives() {
  loadingDrives.value = true;
  try {
    const listed = await usbApi.listUsbDrives();
    drives.value = listed.drives;
    lastChangeAt.value = listed.lastChangeAt;
  } catch (err) {
    toasts.error(err instanceof Error ? err.message : String(err));
  } finally {
    loadingDrives.value = false;
  }
}

/** @type {(() => void) | undefined} */
let stop;
onMounted(() => {
  stop = usb.watch();
  loadDrives();
});
onBeforeUnmount(() => stop?.());
watch(() => props.reload, loadDrives);

/** @param {() => Promise<{ status: import('../api/usbBackup.js').UsbBackupStatus }>} call */
async function act(call) {
  busy.value = true;
  try {
    usb.set((await call()).status);
    return true;
  } catch (err) {
    toasts.error(err instanceof Error ? err.message : String(err));
    return false;
  } finally {
    busy.value = false;
  }
}

/** @param {import('../api/usbBackup.js').UsbDrive} drive */
async function use(drive) {
  if (await act(() => usbApi.chooseUsbDrive(drive.path))) {
    toasts.success(`Keeping a live copy on ${drive.label}`);
  }
}

async function replace() {
  const ok = await confirm.ask({
    title: 'Replace the backup on this drive?',
    message:
      'It holds a live backup from another computer. Replacing it deletes that copy. Keep it if you might need to restore from it.',
    confirmLabel: 'Replace it',
    danger: true,
  });
  const path = inUsePath.value;
  if (!ok || !path) return;
  await act(() => usbApi.chooseUsbDrive(path, true));
}

async function removeSafely() {
  busy.value = true;
  try {
    const { status: next, safe } = await usbApi.removeUsbSafely();
    usb.set(next);
    if (safe) toasts.success('Everything is on the drive. You can pull it out now.');
    else toasts.error(next.message);
  } catch (err) {
    toasts.error(err instanceof Error ? err.message : String(err));
  } finally {
    busy.value = false;
  }
}

async function turnOff() {
  const ok = await confirm.ask({
    title: 'Turn off the USB backup?',
    message: 'Nothing more is copied to the drive. What is on it stays there.',
    confirmLabel: 'Turn off',
  });
  if (ok) await act(usbApi.turnOffUsbBackup);
}

const when = (/** @type {number} */ ms) =>
  new Date(ms).toLocaleTimeString(undefined, { timeStyle: 'medium' });
</script>

<template>
  <section class="card stack usb" aria-labelledby="usb-title" data-testid="usb-backup">
    <h2 id="usb-title"><Usb :size="20" aria-hidden="true" /> USB live backup</h2>
    <p class="muted">
      Keeps a copy of everything on a USB drive as it happens, so if this computer fails, another
      one can carry on from the drive. Use a good USB stick or a small USB SSD, formatted exFAT and
      named AXTIME, and leave it plugged in all day.
    </p>

    <template v-if="status">
      <p
        role="status"
        :class="{ alert: status.warning }"
        data-testid="usb-backup-status"
      >
        <strong>{{ on ? status.drive : 'Off' }}</strong>
        <span v-if="on">: {{ status.warning ? usbWarningText(status) : usbStatusText(status) }}</span>
        <span v-if="on && status.copiedAt" class="muted small"> Last copied {{ when(status.copiedAt) }}.</span>
      </p>
      <div v-if="on" class="row">
        <button
          v-if="status.problem?.code === 'foreign'"
          class="btn btn-danger"
          type="button"
          :disabled="busy"
          @click="replace"
        >
          Replace the backup on it
        </button>
        <button
          v-if="status.state !== 'removed-safely'"
          class="btn"
          type="button"
          :disabled="busy"
          @click="removeSafely"
        >
          Stop and remove safely
        </button>
        <button class="btn" type="button" :disabled="busy" @click="turnOff">Turn off</button>
      </div>
    </template>

    <h3>Drives on this computer</h3>
    <p v-if="loadingDrives" class="muted">Looking for drives…</p>
    <p v-else-if="drives.length === 0" class="muted">
      No USB drive found. Plug one in, then check again.
    </p>
    <ul v-else class="drives" data-testid="usb-drives">
      <li v-for="d in drives" :key="d.path" class="drive">
        <HardDrive :size="18" aria-hidden="true" />
        <span class="drive-name">
          <strong>{{ d.label }}</strong>
          <span class="muted small">
            <template v-if="d.freeBytes !== null"> {{ sizeText(d.freeBytes) }} free</template>
          </span>
          <span v-if="d.backup" class="muted small" data-testid="usb-drive-backup">{{ usbBackupText(d.backup) }}</span>
          <strong
            v-if="d.backup && inUsePath !== d.path && compareUsbBackup(d.backup, lastChangeAt) === 'newer'"
            class="small newer"
            data-testid="usb-drive-newer"
          >Newer than the data on this computer: another computer may have carried on from it.</strong>
        </span>
        <button
          v-if="d.backup && inUsePath !== d.path"
          class="btn"
          type="button"
          :disabled="busy || props.pageBusy"
          @click="emit('restore', d, d.backup && compareUsbBackup(d.backup, lastChangeAt))"
        >
          <RotateCcw :size="16" aria-hidden="true" /> Restore<span class="visually-hidden"> the backup on {{ d.label }}</span>
        </button>
        <button
          class="btn"
          type="button"
          :disabled="busy || props.pageBusy || inUsePath === d.path"
          @click="use(d)"
        >
          {{ inUsePath === d.path ? 'In use' : 'Use this drive' }}<span class="visually-hidden"> {{ d.label }}</span>
        </button>
      </li>
    </ul>
    <p>
      <button class="btn" type="button" :disabled="loadingDrives" @click="loadDrives">
        <RefreshCw :size="16" aria-hidden="true" /> Check again
      </button>
    </p>
  </section>
</template>

<style scoped>
.usb {
  max-width: 48rem;
}
.usb h2 {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.drives {
  list-style: none;
  margin: 0;
  padding: 0;
}
.drive {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) 0;
  border-bottom: var(--border-width) solid var(--color-border);
}
.drive-name {
  flex: 1;
  display: flex;
  flex-direction: column;
}
.small {
  font-size: var(--font-size-1);
}
.newer {
  padding: 0 var(--space-1);
  background: var(--color-warn-soft);
}
</style>
