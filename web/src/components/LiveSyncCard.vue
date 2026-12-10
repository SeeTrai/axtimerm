<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Live results on live.axti.me for this event (phase-10 P10.3): publish, pause or resend it,
     and how the sending is going. Checks again every few seconds while the page is open. -->
<script setup>
import { Cloud, ExternalLink } from '@lucide/vue';
import { onBeforeUnmount, onMounted, ref } from 'vue';
import * as syncApi from '../api/sync.js';
import { syncStatusText } from '../liveSync.js';
import { useToastsStore } from '../stores/toasts.js';

const props = defineProps({
  eventId: { type: Number, required: true },
  /** Club settings, for someone who can connect the club (P10.7b); empty otherwise. */
  settingsPath: { type: String, default: '' },
});

const POLL_MS = 5000;
const toasts = useToastsStore();
/** @type {import('vue').Ref<import('../api/sync.js').EventSync | null>} */
const sync = ref(null);
const busy = ref(false);
const now = ref(Date.now());

async function load() {
  try {
    sync.value = (await syncApi.getEventSync(props.eventId)).sync;
    now.value = Date.now();
  } catch {
    // The status stays as it was; the next check tries again.
  }
}

/** @param {'publish' | 'pause' | 'resync'} action */
async function act(action) {
  busy.value = true;
  try {
    sync.value = (await syncApi.setEventSync(props.eventId, action)).sync;
    now.value = Date.now();
  } catch (err) {
    toasts.error(err instanceof Error ? err.message : String(err));
  } finally {
    busy.value = false;
  }
}

/** @type {ReturnType<typeof setInterval> | undefined} */
let poll;
onMounted(() => {
  load();
  poll = setInterval(() => {
    if (document.visibilityState === 'visible') load();
  }, POLL_MS);
});
onBeforeUnmount(() => clearInterval(poll));
</script>

<template>
  <section v-if="sync" class="card stack live-sync" aria-labelledby="live-sync-title" data-testid="live-sync">
    <h3 id="live-sync-title"><Cloud :size="18" aria-hidden="true" /> Live results online</h3>
    <p role="status" :class="{ alert: sync.status === 'error' }" data-testid="live-sync-status">
      {{ syncStatusText(sync, now) }}
    </p>
    <p v-if="sync.status === 'no_key' && settingsPath">
      <RouterLink :to="settingsPath" data-testid="live-sync-connect">Connect this club first</RouterLink>
    </p>
    <p v-if="sync.liveUrl">
      <a :href="sync.liveUrl" target="_blank" rel="noopener noreferrer">
        <ExternalLink :size="16" aria-hidden="true" /> Open the online results
      </a>
    </p>
    <div class="row">
      <button
        v-if="!sync.enabled"
        class="btn btn-primary"
        type="button"
        :disabled="busy"
        @click="act('publish')"
      >
        {{ sync.published ? 'Turn back on' : 'Publish to live.axti.me' }}
      </button>
      <template v-else>
        <button class="btn" type="button" :disabled="busy" @click="act('resync')">Send everything again</button>
        <button class="btn" type="button" :disabled="busy" @click="act('pause')">Pause</button>
      </template>
    </div>
  </section>
</template>

<style scoped>
.live-sync h3 {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  font-size: var(--font-size-3);
}
.live-sync a {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
}
.row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
