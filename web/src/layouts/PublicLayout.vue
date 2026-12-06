<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- Results and displays: minimal chrome, big type. -->
<script setup>
import AppHeader from '../components/AppHeader.vue';
</script>

<template>
  <div class="layout layout-public">
    <AppHeader />
    <main class="layout-main">
      <slot />
    </main>
  </div>
</template>
