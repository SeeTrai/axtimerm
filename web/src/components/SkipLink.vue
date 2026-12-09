<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- First thing keyboard users reach: jumps past the header and navigation. -->
<template>
  <a class="skip-link" href="#main">Skip to content</a>
</template>

<style scoped>
.skip-link {
  position: absolute;
  z-index: 100;
  top: var(--space-2);
  left: var(--space-2);
  padding: var(--space-2) var(--space-3);
  background: var(--color-surface);
  border: 2px solid var(--color-focus);
  border-radius: var(--radius-1);
  transform: translateY(-200%);
}
.skip-link:focus {
  transform: none;
}
/* Printed pages (PIN cards, printables) show only their own content. */
@media print {
  .skip-link {
    display: none;
  }
}
</style>
