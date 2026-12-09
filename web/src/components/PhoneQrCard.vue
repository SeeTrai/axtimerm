<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- A QR code that opens a page on a phone (phase-08 P8.4): point a phone's camera at the
     laptop's screen instead of typing an IP address. Hidden when there is no network to share. -->
<script setup>
import { renderSVG } from 'uqr';
import { computed, onMounted, ref } from 'vue';
import { fetchLan } from '../api/lan.js';
import { phoneUrl } from '../lan.js';

const props = defineProps({
  /** The page to open, as a path on this server (`/c/club/events/1`). */
  path: { type: String, required: true },
  title: { type: String, default: 'Open on a phone' },
});

/** @type {import('vue').Ref<import('../api/lan.js').LanInfo | null>} */
const lan = ref(null);
onMounted(async () => {
  try {
    lan.value = await fetchLan();
  } catch {
    // Without the addresses the page's own address still works when it isn't localhost.
    lan.value = { urls: [], mdnsUrl: null };
  }
});

const url = computed(() =>
  lan.value
    ? phoneUrl({ origin: window.location.origin, lanUrls: lan.value.urls, path: props.path })
    : null,
);
const mdns = computed(() => (lan.value?.mdnsUrl ? `${lan.value.mdnsUrl}${props.path}` : null));
const svg = computed(() =>
  url.value ? renderSVG(url.value, { pixelSize: 4, whiteColor: '#fff', blackColor: '#000' }) : '',
);
</script>

<template>
  <section v-if="url" class="card phone-qr" aria-labelledby="phone-qr-title">
    <!-- The SVG is made here from our own URL, so v-html is safe. -->
    <div class="qr" aria-hidden="true" v-html="svg" />
    <div>
      <h3 id="phone-qr-title">{{ title }}</h3>
      <p class="muted">Point a phone's camera at the code, or type:</p>
      <p class="url"><strong>{{ url }}</strong></p>
      <p v-if="mdns" class="url muted">or {{ mdns }}</p>
      <p class="muted small">The phone must be on the same Wi-Fi as this computer.</p>
    </div>
  </section>
</template>

<style scoped>
.phone-qr {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
}
.phone-qr h3 {
  margin: 0 0 var(--space-1);
  font-size: var(--font-size-3);
}
.phone-qr p {
  margin: 0 0 var(--space-1);
}
.qr :deep(svg) {
  width: 10rem;
  height: 10rem;
}
.url {
  word-break: break-all;
}
.small {
  font-size: var(--font-size-1);
}
</style>
