<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<script setup>
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import ConfirmHost from './components/ConfirmHost.vue';
import ToastHost from './components/ToastHost.vue';
import AdminLayout from './layouts/AdminLayout.vue';
import OperatorLayout from './layouts/OperatorLayout.vue';
import PublicLayout from './layouts/PublicLayout.vue';

const layouts = { public: PublicLayout, operator: OperatorLayout, admin: AdminLayout };
const route = useRoute();
const layout = computed(() => layouts[route.meta.layout] ?? PublicLayout);
</script>

<template>
  <component :is="layout">
    <RouterView />
  </component>
  <ToastHost />
  <ConfirmHost />
</template>
