<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<script setup>
import { MapPinOff } from '@lucide/vue';
import EmptyState from '../components/EmptyState.vue';
</script>

<template>
  <section class="stack">
    <h1>Page not found</h1>
    <EmptyState
      :icon="MapPinOff"
      title="Nothing at this address"
      text="The link may be old, or the page moved."
    >
      <RouterLink class="btn" to="/">Go to the home page</RouterLink>
    </EmptyState>
  </section>
</template>
