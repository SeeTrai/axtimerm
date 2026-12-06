<!-- SPDX-License-Identifier: GPL-3.0-only -->
<script setup>
import { computed } from 'vue';
import { useRoute } from 'vue-router';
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
</template>
