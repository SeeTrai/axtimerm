<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- Club setup: desktop first with a sidebar, a tab strip on tablets and phones. -->
<script setup>
import AppHeader from '../components/AppHeader.vue';
import ClubNav from '../components/ClubNav.vue';
import DemoBanner from '../components/DemoBanner.vue';
import SkipLink from '../components/SkipLink.vue';
</script>

<template>
  <div class="layout layout-admin">
    <SkipLink />
    <AppHeader />
    <DemoBanner />
    <div class="layout-body">
      <ClubNav variant="side" />
      <main id="main" class="layout-main" tabindex="-1">
        <slot />
      </main>
    </div>
  </div>
</template>
