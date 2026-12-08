<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- Event-day screens: large touch targets, a bottom tab bar for one-handed use on a phone. -->
<script setup>
import AppHeader from '../components/AppHeader.vue';
import ClubNav from '../components/ClubNav.vue';
import DemoBanner from '../components/DemoBanner.vue';
import SkipLink from '../components/SkipLink.vue';
</script>

<template>
  <div class="layout layout-operator">
    <SkipLink />
    <AppHeader />
    <DemoBanner />
    <div class="layout-body">
      <ClubNav variant="bottom" />
      <main id="main" class="layout-main" tabindex="-1">
        <slot />
      </main>
    </div>
  </div>
</template>
