<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- Club setup: desktop first, still usable on a tablet. -->
<script setup>
import AppHeader from '../components/AppHeader.vue';
</script>

<template>
  <div class="layout layout-admin">
    <AppHeader />
    <main class="layout-main">
      <slot />
    </main>
  </div>
</template>
