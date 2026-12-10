<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- The red bar on race-day screens when the USB live backup has stopped or fallen behind
     (phase 12, P12.4): plain words, and the way to the Backups page for someone who can fix it. -->
<script setup>
import { HardDrive } from '@lucide/vue';
import { computed, onBeforeUnmount, watch } from 'vue';
import { useAuthStore } from '../stores/auth.js';
import { useUsbBackupStore } from '../stores/usbBackup.js';
import { usbWarningText } from '../usbBackup.js';

const auth = useAuthStore();
const usb = useUsbBackupStore();
/** @type {(() => void) | undefined} */
let stop;
// Only signed-in people see it (the status says where the drive is), so check only then.
watch(
  () => auth.loggedIn,
  (on) => {
    if (on && !stop) stop = usb.watch();
    if (!on && stop) {
      stop();
      stop = undefined;
    }
  },
  { immediate: true },
);
onBeforeUnmount(() => stop?.());
const text = computed(() => (usb.status && usb.warning ? usbWarningText(usb.status) : ''));
</script>

<template>
  <p v-if="text" class="usb-bar" role="alert" data-testid="usb-backup-bar">
    <HardDrive :size="16" aria-hidden="true" />
    <span>
      {{ text }}
      <RouterLink v-if="auth.can('backups.manage')" to="/backups">Backups</RouterLink>
    </span>
  </p>
</template>

<style scoped>
.usb-bar {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  padding: var(--space-1) var(--space-4);
  font-size: var(--font-size-1);
  color: var(--color-text);
  background: var(--color-danger-soft);
  border-bottom: var(--border-width) solid var(--color-danger);
}
.usb-bar svg {
  flex: none;
  color: var(--color-danger);
}
</style>
