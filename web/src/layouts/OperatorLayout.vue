<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- Event-day screens: large touch targets, usable one-handed on a phone. -->
<script setup>
import AppHeader from '../components/AppHeader.vue';
</script>

<template>
  <div class="layout layout-operator">
    <AppHeader />
    <main class="layout-main">
      <slot />
    </main>
  </div>
</template>
