<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<script setup>
import { Lock } from '@lucide/vue';
import EmptyState from '../components/EmptyState.vue';
</script>

<template>
  <section class="stack">
    <h1>Not allowed</h1>
    <EmptyState
      :icon="Lock"
      title="Your login doesn’t include this page"
      text="Ask a club admin if you need access."
    >
      <RouterLink class="btn" to="/">Go to the home page</RouterLink>
    </EmptyState>
  </section>
</template>
