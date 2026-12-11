<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- The QR code of one entry (issue #157), for car labels and the registration sheet. It holds
     only the entry code (`AXT-12-345-0A7QK`): no name or contact details. Made here with uqr, so it
     works offline. -->
<script setup>
import { renderSVG } from 'uqr';
import { computed } from 'vue';

const props = defineProps({
  /** The entry's `entryCode`, as the server gives it. */
  code: { type: String, required: true },
  /** Show the code as text under the QR code, for typing it when a scanner can't read it. */
  showText: { type: Boolean, default: false },
});

// Quiet zone of 2 modules: enough for scanners, and it keeps the code big on a 1 inch label.
const svg = computed(() =>
  renderSVG(props.code, { border: 2, pixelSize: 4, whiteColor: '#fff', blackColor: '#000' }),
);
</script>

<template>
  <span class="entry-qr" :data-code="code">
    <!-- The SVG is made here from our own code text, so v-html is safe. -->
    <span class="qr" role="img" :aria-label="`Entry code ${code}`" v-html="svg" />
    <span v-if="showText" class="code">{{ code }}</span>
  </span>
</template>

<style scoped>
.entry-qr {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-1);
}
.qr {
  display: block;
  width: 100%;
  aspect-ratio: 1;
}
.qr :deep(svg) {
  display: block;
  width: 100%;
  height: 100%;
}
.code {
  font-family: var(--font-mono);
  font-size: var(--font-size-1);
}
</style>
