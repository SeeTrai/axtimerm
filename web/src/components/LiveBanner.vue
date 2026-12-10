<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- The club home's offer to put the results online (phase-10 P10.7b), for club admins until the
     club is connected to live.axti.me or someone says not to ask again. Never for the demo club.
     Showing it asks only this server, never live.axti.me. -->
<script setup>
import { Cloud } from '@lucide/vue';
import { onMounted, ref } from 'vue';
import * as syncApi from '../api/sync.js';
import { useToastsStore } from '../stores/toasts.js';

const props = defineProps({
  clubId: { type: Number, required: true },
  shortName: { type: String, required: true },
});

const toasts = useToastsStore();
const show = ref(false);

onMounted(async () => {
  try {
    show.value = (await syncApi.getClubSync(props.clubId)).prompt;
  } catch {
    // Not worth an error on the club home.
  }
});

async function dontAsk() {
  try {
    show.value = (await syncApi.setLivePrompt(props.clubId, true)).prompt;
  } catch (err) {
    toasts.error(err instanceof Error ? err.message : String(err));
  }
}
</script>

<template>
  <aside v-if="show" class="card live-banner" aria-label="Live results online" data-testid="live-banner">
    <Cloud :size="22" aria-hidden="true" />
    <p>
      <strong>Put your results online.</strong>
      Family and members follow along from anywhere on live.axti.me. Free.
    </p>
    <div class="actions">
      <RouterLink class="btn btn-primary" :to="`/c/${shortName}/admin/settings#live`">Connect</RouterLink>
      <button class="btn" type="button" @click="dontAsk">Don’t ask again</button>
    </div>
  </aside>
</template>

<style scoped>
.live-banner {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
}
.live-banner p {
  flex: 1 1 16rem;
  margin: 0;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
