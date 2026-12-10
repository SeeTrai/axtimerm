<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- One line on the event home about the USB live backup (phase 12, P12.4), for signed-in
     people: up to date, or what is wrong. Someone who can manage backups gets the way to them. -->
<script setup>
import { Usb } from '@lucide/vue';
import { computed, onBeforeUnmount, onMounted } from 'vue';
import { useAuthStore } from '../stores/auth.js';
import { useUsbBackupStore } from '../stores/usbBackup.js';
import { usbStatusText, usbWarningText } from '../usbBackup.js';

const auth = useAuthStore();
const usb = useUsbBackupStore();
/** @type {(() => void) | undefined} */
let stop;
onMounted(() => {
  stop = usb.watch();
});
onBeforeUnmount(() => stop?.());
const manage = computed(() => auth.can('backups.manage'));
const shown = computed(() => usb.status && (usb.status.enabled || manage.value));
const text = computed(() =>
  usb.status ? (usb.warning ? usbWarningText(usb.status) : usbStatusText(usb.status)) : '',
);
</script>

<template>
  <section v-if="shown" class="card usb-line" aria-labelledby="usb-line-title" data-testid="usb-backup-line">
    <h3 id="usb-line-title"><Usb :size="18" aria-hidden="true" /> USB backup</h3>
    <p :class="{ alert: usb.warning }">{{ text }}</p>
    <p v-if="manage"><RouterLink to="/backups">Backups</RouterLink></p>
  </section>
</template>

<style scoped>
.usb-line h3 {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
</style>
