<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Race-day consoles: the event bar instead of the club menu, and the whole window for the work. -->
<script setup>
import AppHeader from '../components/AppHeader.vue';
import DemoBanner from '../components/DemoBanner.vue';
import EventBar from '../components/EventBar.vue';
import SkipLink from '../components/SkipLink.vue';
</script>

<template>
  <div class="layout layout-operator">
    <SkipLink />
    <AppHeader />
    <DemoBanner />
    <EventBar />
    <main id="main" class="layout-main" tabindex="-1">
      <slot />
    </main>
  </div>
</template>
