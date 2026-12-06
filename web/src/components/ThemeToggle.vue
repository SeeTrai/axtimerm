<!-- SPDX-License-Identifier: GPL-3.0-only -->
<script setup>
import { Monitor, Moon, Sun } from '@lucide/vue';
import { computed } from 'vue';
import { cycleTheme, theme } from '../theme.js';

const VIEWS = {
  system: { icon: Monitor, label: 'Theme: match device' },
  light: { icon: Sun, label: 'Theme: light' },
  dark: { icon: Moon, label: 'Theme: dark' },
};
const view = computed(() => VIEWS[theme.value]);
</script>

<template>
  <button
    class="icon-btn"
    type="button"
    :aria-label="view.label"
    :title="view.label"
    data-testid="theme-toggle"
    :data-theme-choice="theme"
    @click="cycleTheme"
  >
    <component :is="view.icon" :size="18" aria-hidden="true" />
  </button>
</template>
