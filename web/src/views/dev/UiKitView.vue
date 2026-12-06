<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!--
  Living style guide: every shared component and token in one place, so new screens reuse them
  instead of inventing their own (conventions §7, "UI rules"). Not linked from the app; open
  /dev/ui directly.
-->
<script setup>
import { Plus, Trash2 } from '@lucide/vue';
import { ref } from 'vue';
import AppDialog from '../../components/AppDialog.vue';
import EmptyState from '../../components/EmptyState.vue';
import FormField from '../../components/FormField.vue';
import PageHeader from '../../components/PageHeader.vue';
import SelectField from '../../components/SelectField.vue';
import ThemeMenu from '../../components/ThemeMenu.vue';
import { useConfirmStore } from '../../stores/confirm.js';
import { useToastsStore } from '../../stores/toasts.js';

const toasts = useToastsStore();
const confirm = useConfirmStore();

const COLORS = [
  'bg',
  'surface',
  'text',
  'text-muted',
  'border',
  'accent',
  'accent-text',
  'focus',
  'ok',
  'warn',
  'danger',
];
const RUN_GROUPS = ['red', 'blue', 'green', 'yellow', 'orange', 'purple', 'white'];
const SPACES = [1, 2, 3, 4, 5, 6, 7];
const FONT_SIZES = [1, 2, 3, 4, 5, 6];

const text = ref('');
const withError = ref('ab');
const choice = ref('time_keeper');
const checked = ref(true);
const dialogOpen = ref(false);
const lastAnswer = ref('');

async function askConfirm() {
  const ok = await confirm.ask({
    title: 'Delete this run?',
    message: 'The example confirm dialog. Nothing is deleted.',
    confirmLabel: 'Delete',
    danger: true,
  });
  lastAnswer.value = ok ? 'Confirmed' : 'Cancelled';
}
</script>

<template>
  <section class="stack ui-kit">
    <PageHeader
      title="UI kit"
      description="The shared components and design tokens. Build new screens from these."
    >
      <template #actions><ThemeMenu /></template>
    </PageHeader>

    <h2>Colors</h2>
    <ul class="swatches">
      <li v-for="name in COLORS" :key="name">
        <span class="swatch" :style="{ background: `var(--color-${name})` }" />
        <code>--color-{{ name }}</code>
      </li>
    </ul>
    <h3>Run groups</h3>
    <p class="muted">Always show the group name too; color is never the only signal.</p>
    <ul class="swatches">
      <li v-for="name in RUN_GROUPS" :key="name">
        <span class="swatch" :style="{ background: `var(--run-group-${name})` }" />
        <code>--run-group-{{ name }}</code>
      </li>
    </ul>

    <h2>Type</h2>
    <p v-for="n in FONT_SIZES" :key="n" :style="{ fontSize: `var(--font-size-${n})` }">
      <code>--font-size-{{ n }}</code> Top time 45.123
    </p>
    <p class="mono">.mono for times and car numbers: 45.123 · 1:02.004 · #42</p>

    <h2>Spacing</h2>
    <ul class="spaces">
      <li v-for="n in SPACES" :key="n">
        <span class="space-bar" :style="{ width: `var(--space-${n})` }" />
        <code>--space-{{ n }}</code>
      </li>
    </ul>

    <h2>Buttons</h2>
    <div class="row">
      <button class="btn btn-primary" type="button"><Plus :size="18" aria-hidden="true" /> Primary</button>
      <button class="btn" type="button">Default</button>
      <button class="btn btn-danger" type="button"><Trash2 :size="18" aria-hidden="true" /> Danger</button>
      <button class="btn" type="button" disabled>Disabled</button>
      <button class="btn-link" type="button">Link button</button>
      <button class="icon-btn" type="button" aria-label="Icon button"><Plus :size="18" aria-hidden="true" /></button>
    </div>

    <h2>Form fields</h2>
    <div class="form">
      <FormField v-model="text" label="Text field" hint="A hint under the field" />
      <FormField v-model="withError" label="Field with an error" error="Use at least 3 characters" />
      <SelectField
        v-model="choice"
        label="Select field"
        :options="[
          { value: 'time_keeper', label: 'Time Keeper' },
          { value: 'registrar', label: 'Registrar' },
        ]"
      />
      <label class="check"><input v-model="checked" type="checkbox" /> Checkbox</label>
    </div>

    <h2>Messages</h2>
    <p class="alert" role="alert">An alert for an error the person must read.</p>
    <div class="row">
      <button class="btn" type="button" @click="toasts.push('Saved the info toast')">Info toast</button>
      <button class="btn" type="button" @click="toasts.success('Club settings saved')">Success toast</button>
      <button class="btn" type="button" @click="toasts.error(new Error('Cannot reach the server'))">
        Error toast
      </button>
    </div>

    <h2>Dialogs</h2>
    <div class="row">
      <button class="btn" type="button" @click="dialogOpen = true">Open a dialog</button>
      <button class="btn" type="button" @click="askConfirm">Ask to confirm</button>
      <span v-if="lastAnswer" class="muted" data-testid="confirm-answer">{{ lastAnswer }}</span>
    </div>
    <AppDialog v-model:open="dialogOpen" title="Example dialog">
      <div class="stack">
        <p>Built on &lt;dialog&gt;: Escape and focus trapping come from the browser.</p>
        <div class="form-actions">
          <button class="btn btn-primary" type="button" @click="dialogOpen = false">Close</button>
        </div>
      </div>
    </AppDialog>

    <h2>Empty state</h2>
    <EmptyState title="No events yet" text="Create the first event of the season.">
      <button class="btn btn-primary" type="button">Create event</button>
    </EmptyState>

    <h2>Card</h2>
    <div class="card">A card groups related content on a surface.</div>
  </section>
</template>

<style scoped>
.ui-kit {
  max-width: 60rem;
}
.ui-kit h2 {
  margin-top: var(--space-6);
}
.swatches {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr));
  gap: var(--space-2);
  padding: 0;
  list-style: none;
}
.swatches li,
.spaces li {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.swatch {
  width: var(--tap-target);
  height: var(--tap-target);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
}
.spaces {
  display: grid;
  gap: var(--space-1);
  padding: 0;
  list-style: none;
}
.space-bar {
  height: var(--space-3);
  background: var(--color-accent);
}
.row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
}
.check {
  display: flex;
  gap: var(--space-2);
  align-items: center;
}
</style>
