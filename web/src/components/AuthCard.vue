<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!--
  The frame for signing in and setting up (UI redesign, step 12): one card in the middle of the
  window with the app's mark, a title and the form, so a login reads as a login on a phone, a
  tablet at the timing table or a laptop, instead of a bare form in the corner of a wide page.
-->
<script setup>
defineProps({
  title: { type: String, required: true },
  /** The title's heading level: 1 on its own page, lower where it is shown inside another (the UI kit). */
  level: { type: Number, default: 1 },
  /** A line under the title, such as the event a worker logs in to. */
  subtitle: { type: String, default: '' },
  /** Room for a longer form, such as the setup wizard. */
  wide: { type: Boolean, default: false },
});
</script>

<template>
  <section class="auth" :class="{ wide }">
    <div class="card auth-card stack">
      <header class="auth-head">
        <img class="auth-mark" src="/icon-192.png" alt="" width="44" height="44" />
        <div>
          <component :is="`h${level}`" class="title">{{ title }}</component>
          <p v-if="subtitle || $slots.subtitle" class="muted">
            <slot name="subtitle">{{ subtitle }}</slot>
          </p>
        </div>
      </header>
      <slot />
    </div>
    <div v-if="$slots.after" class="auth-after">
      <slot name="after" />
    </div>
  </section>
</template>

<style scoped>
.auth {
  display: grid;
  justify-items: center;
  gap: var(--space-4);
  padding-block: var(--space-6);
}
.auth-card,
.auth-after {
  width: 100%;
  max-width: 26rem;
}
.wide .auth-card,
.wide .auth-after {
  max-width: 36rem;
}
.auth-card {
  padding: var(--space-5);
  border-radius: var(--radius-3);
  box-shadow: var(--shadow-2);
}
.auth-head {
  display: flex;
  gap: var(--space-3);
  align-items: center;
}
/* The same size whatever the level, so the card looks alike in the UI kit. */
.title {
  font-size: var(--font-size-5);
}
.auth-mark {
  flex: none;
  width: var(--tap-target);
  height: var(--tap-target);
}
/* The form fills the card: the card is the measure. */
.auth-card :deep(.form) {
  max-width: none;
}
.auth-after {
  font-size: var(--font-size-1);
  text-align: center;
}
@media (max-width: 39.99rem) {
  .auth {
    padding-block: var(--space-3);
  }
  .auth-card {
    padding: var(--space-4);
  }
}
@media print {
  .auth-card {
    box-shadow: none;
  }
}
</style>
