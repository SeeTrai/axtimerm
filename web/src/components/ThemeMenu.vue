<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- Header button that opens the theme list. Two taps from any screen, so a worker who walks
     into the sun can switch to Sunlight without leaving what they're doing. -->
<script setup>
import { Check, Contrast, Monitor, Moon, Sun, SunMedium } from '@lucide/vue';
import { computed, nextTick, onBeforeUnmount, ref, useId } from 'vue';
import { setTheme, THEME_OPTIONS, theme } from '../theme.js';

const ICONS = { system: Monitor, light: Sun, dark: Moon, sun: SunMedium, contrast: Contrast };

const open = ref(false);
const menuId = useId();
/** @type {import('vue').Ref<HTMLElement | null>} */
const root = ref(null);
/** @type {import('vue').Ref<HTMLButtonElement | null>} */
const button = ref(null);
const current = computed(() => THEME_OPTIONS.find((t) => t.id === theme.value) ?? THEME_OPTIONS[0]);

/** @returns {HTMLElement[]} */
const items = () => [...(root.value?.querySelectorAll('[role="menuitemradio"]') ?? [])];

/** @param {PointerEvent} e */
function onOutside(e) {
  if (root.value && !root.value.contains(/** @type {Node} */ (e.target))) close(false);
}

async function show() {
  open.value = true;
  document.addEventListener('pointerdown', onOutside);
  await nextTick();
  (items().find((el) => el.getAttribute('aria-checked') === 'true') ?? items()[0])?.focus();
}

/** @param {boolean} [refocus] */
function close(refocus = true) {
  open.value = false;
  document.removeEventListener('pointerdown', onOutside);
  if (refocus) button.value?.focus();
}
onBeforeUnmount(() => document.removeEventListener('pointerdown', onOutside));

/** @param {import('../theme.js').ThemeChoice} id */
function choose(id) {
  setTheme(id);
  close();
}

/** Arrow keys move through the list; Escape and Tab close it. @param {KeyboardEvent} e */
function onKey(e) {
  const list = items();
  const at = list.indexOf(/** @type {HTMLElement} */ (document.activeElement));
  if (e.key === 'Escape') {
    e.preventDefault();
    close();
  } else if (e.key === 'Tab') {
    close(false);
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const step = e.key === 'ArrowDown' ? 1 : -1;
    list[(at + step + list.length) % list.length]?.focus();
  } else if (e.key === 'Home' || e.key === 'End') {
    e.preventDefault();
    list[e.key === 'Home' ? 0 : list.length - 1]?.focus();
  }
}
</script>

<template>
  <div ref="root" class="theme-menu">
    <button
      ref="button"
      class="icon-btn"
      type="button"
      :aria-label="`Theme: ${current.label}`"
      :title="`Theme: ${current.label}`"
      aria-haspopup="menu"
      :aria-expanded="open ? 'true' : 'false'"
      :aria-controls="menuId"
      data-testid="theme-menu"
      :data-theme-choice="theme"
      @click="open ? close() : show()"
    >
      <component :is="ICONS[current.id]" :size="18" aria-hidden="true" />
    </button>
    <div v-if="open" :id="menuId" class="theme-list" role="menu" aria-label="Theme" @keydown="onKey">
      <button
          v-for="option in THEME_OPTIONS"
          :key="option.id"
          type="button"
          role="menuitemradio"
          :aria-checked="theme === option.id ? 'true' : 'false'"
          :data-theme-option="option.id"
          @click="choose(option.id)"
        >
          <component :is="ICONS[option.id]" :size="18" aria-hidden="true" />
          <span class="text">
            <span>{{ option.label }}</span>
            <span v-if="option.hint" class="hint">{{ option.hint }}</span>
          </span>
          <Check v-if="theme === option.id" :size="18" aria-hidden="true" />
        </button>
    </div>
  </div>
</template>

<style scoped>
.theme-menu {
  position: relative;
}
.theme-list {
  position: absolute;
  z-index: 40;
  top: calc(100% + var(--space-1));
  right: 0;
  width: max-content;
  max-width: min(20rem, calc(100vw - 2 * var(--space-4)));
  padding: var(--space-1);
  background: var(--color-surface);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-2);
  box-shadow: var(--shadow-2);
}
.theme-list button {
  display: flex;
  gap: var(--space-3);
  align-items: center;
  width: 100%;
  min-height: var(--tap-target);
  padding: var(--space-2) var(--space-3);
  border: 0;
  border-radius: var(--radius-1);
  background: transparent;
  color: var(--color-text);
  text-align: left;
}
.theme-list button:hover,
.theme-list button:focus-visible {
  background: var(--color-bg);
}
.theme-list button[aria-checked='true'] {
  font-weight: 700;
}
.text {
  display: grid;
  flex: 1;
}
.hint {
  font-size: var(--font-size-1);
  font-weight: var(--font-weight-body);
  color: var(--color-text-muted);
}
</style>
