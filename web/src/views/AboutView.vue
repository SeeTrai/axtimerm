<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<script setup>
import { CircleAlert, CircleCheck } from '@lucide/vue';
import { onMounted, ref } from 'vue';
import { fetchHealth } from '../api/health.js';
import { SOURCE_URL, sourceUrlFor } from '../source.js';

/** @type {import('vue').Ref<import('../api/health.js').Health | null>} */
const health = ref(null);
const error = ref('');

onMounted(async () => {
  try {
    health.value = await fetchHealth();
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  }
});
</script>

<template>
  <section class="stack">
    <h1>About this server</h1>
    <p class="muted">AXti.me RM: registration, timing and live results for autocross.</p>

    <div class="card" aria-live="polite">
      <h2 class="card-title">Server status</h2>
      <p v-if="error" class="status status-bad">
        <CircleAlert :size="18" aria-hidden="true" /> {{ error }}
      </p>
      <p v-else-if="!health" class="muted">Checking…</p>
      <dl v-else class="facts" data-testid="health">
        <dt>Status</dt>
        <dd class="status status-ok"><CircleCheck :size="18" aria-hidden="true" /> Running</dd>
        <dt>Version</dt>
        <dd class="mono" data-testid="version">{{ health.version }}</dd>
        <dt>Node.js</dt>
        <dd class="mono">{{ health.node }}</dd>
        <dt>Database</dt>
        <dd v-if="health.db" data-testid="db">
          Schema version <span class="mono">{{ health.db.schemaVersion }}</span>
        </dd>
        <dd v-else>Not open</dd>
      </dl>
    </div>

    <div class="card" data-testid="source">
      <h2 class="card-title">Free software</h2>
      <p>
        AXti.me RM is free software under the GNU Affero General Public License, version 3. You
        may use, study, share and change it. If you run a changed version for others, offer them
        its source too.
      </p>
      <p>
        Source code:
        <a :href="sourceUrlFor(health?.version)" rel="noopener">{{ SOURCE_URL }}</a>
      </p>
    </div>
  </section>
</template>

<style scoped>
.card-title {
  font-size: var(--font-size-3);
  margin-bottom: var(--space-3);
}
.facts {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: var(--space-2) var(--space-4);
}
.facts dt {
  color: var(--color-text-muted);
}
.facts dd {
  margin: 0;
  overflow-wrap: anywhere;
}
.status {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
}
.status-ok {
  color: var(--color-ok);
}
.status-bad {
  color: var(--color-danger);
}
</style>
