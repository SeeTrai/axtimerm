<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<script setup>
import { RefreshCw, Wifi, WifiOff } from '@lucide/vue';
import { computed } from 'vue';
import { useConnectionStatus } from '../realtime/socket.js';

const { status } = useConnectionStatus();

const view = computed(
  () =>
    ({
      connected: { label: 'Connected', icon: Wifi },
      reconnecting: { label: 'Reconnecting…', icon: RefreshCw },
      offline: { label: 'Offline', icon: WifiOff },
    })[status.value],
);
</script>

<template>
  <span
    class="connection-badge"
    :class="`connection-badge-${status}`"
    role="status"
    data-testid="connection"
    :data-status="status"
  >
    <component :is="view.icon" :size="16" aria-hidden="true" />
    <span class="connection-badge-label">{{ view.label }}</span>
  </span>
</template>

<style scoped>
.connection-badge {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) var(--space-2);
  border: var(--border-width) solid currentColor;
  border-radius: var(--radius-pill);
  font-size: var(--font-size-1);
  font-weight: 600;
  white-space: nowrap;
}
.connection-badge-connected {
  color: var(--color-ok);
}
.connection-badge-reconnecting {
  color: var(--color-warn);
}
.connection-badge-offline {
  color: var(--color-danger);
}
/* Phones: the icon and color carry it; the label stays for screen readers and tests. */
@media (max-width: 40rem) {
  .connection-badge {
    padding: var(--space-1);
  }
  .connection-badge-label {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
}
</style>
