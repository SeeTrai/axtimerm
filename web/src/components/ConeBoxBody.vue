<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- The inside of one Cone Counter box (P4B.6): run group stripe, car, driver, time or "queued",
     and the cones and penalty called so far. The view puts it in a button (advanced) or a div. -->
<script setup>
import { hitsText } from '../coneCounter.js';
import { formatMs, PENALTY_LABELS } from '../timeKeeper.js';

defineProps({
  /** @type {import('vue').PropType<import('../coneCounter.js').ConeRun>} */
  run: { type: Object, required: true },
  /** @type {import('vue').PropType<{ carNumber: string, firstName: string, lastName: string, className: string } | undefined>} */
  driver: { type: Object, default: undefined },
  color: { type: String, default: undefined },
  /** Show the per-station calls (advanced mode). */
  stations: { type: Boolean, default: false },
});
</script>

<template>
  <span class="stripe" :style="{ background: color ?? 'transparent' }" aria-hidden="true" />
  <strong class="num">{{ driver?.carNumber ?? '?' }}</strong>
  <span class="who">
    {{ driver?.firstName }} {{ driver?.lastName }}
    <span class="muted small">
      {{ driver?.className }} · {{ run.status === 'F' ? (run.rawMs > 0 ? formatMs(run.rawMs) : 'finished') : 'queued' }}
    </span>
  </span>
  <span class="calls">
    <strong class="total" :aria-label="`${run.cones} cones`">{{ run.cones }}</strong>
    <span v-if="run.penalty" class="penalty">{{ PENALTY_LABELS[/** @type {'dnf' | 'off' | 'rerun'} */ (run.penalty)] }}</span>
    <span v-if="stations && hitsText(run.coneHits)" class="muted small">{{ hitsText(run.coneHits) }}</span>
  </span>
</template>

<style scoped>
.stripe {
  flex: none;
  align-self: stretch;
  width: var(--space-1);
  border-radius: var(--radius-1);
}
.num {
  min-width: 3ch;
  font-size: var(--font-size-5);
}
.who {
  display: grid;
  flex: 1;
  min-width: 0;
  font-weight: 600;
}
.small {
  font-size: var(--font-size-1);
  font-weight: 400;
}
.calls {
  display: grid;
  justify-items: end;
}
.total {
  font-size: var(--font-size-5);
}
.penalty {
  padding: 0 var(--space-2);
  border: var(--border-width) solid var(--color-danger);
  border-radius: var(--radius-pill);
  color: var(--color-danger);
  font-weight: 700;
}
</style>
