<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Results and displays: minimal chrome, big type. -->
<script setup>
import AppHeader from '../components/AppHeader.vue';
import DemoBanner from '../components/DemoBanner.vue';
import SkipLink from '../components/SkipLink.vue';
</script>

<template>
  <div class="layout layout-public">
    <SkipLink />
    <AppHeader />
    <DemoBanner />
    <main id="main" class="layout-main" tabindex="-1">
      <slot />
    </main>
  </div>
</template>
