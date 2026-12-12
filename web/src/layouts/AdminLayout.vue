<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Club setup: the club menu as a strip under the header, and the full width for tables. -->
<script setup>
import AppHeader from '../components/AppHeader.vue';
import ClubNav from '../components/ClubNav.vue';
import DemoBanner from '../components/DemoBanner.vue';
import SignInEndingBanner from '../components/SignInEndingBanner.vue';
import SkipLink from '../components/SkipLink.vue';
import UsbBackupBar from '../components/UsbBackupBar.vue';
</script>

<template>
  <div class="layout layout-admin">
    <SkipLink />
    <AppHeader />
    <DemoBanner />
    <SignInEndingBanner />
    <UsbBackupBar />
    <ClubNav />
    <main id="main" class="layout-main" tabindex="-1">
      <slot />
    </main>
  </div>
</template>
