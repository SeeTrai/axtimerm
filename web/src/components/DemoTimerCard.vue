<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Start, stop or speed up the demo timer, which runs the demo club's event by itself. -->
<script setup>
import { Play, Square, Timer } from '@lucide/vue';
import { onBeforeUnmount, ref, watch } from 'vue';
import * as demoApi from '../api/demo.js';
import { DEMO_SPEEDS, timerText } from '../demo.js';
import { useDemoStore } from '../stores/demo.js';
import { useToastsStore } from '../stores/toasts.js';

const demo = useDemoStore();
const toasts = useToastsStore();
const busy = ref(false);
const speed = ref(1);

watch(
  () => demo.info?.timer.speed,
  (value) => {
    if (value) speed.value = value;
  },
  { immediate: true },
);

/** @param {boolean} running */
async function set(running) {
  busy.value = true;
  try {
    demo.set(await demoApi.setDemoTimer({ running, speed: speed.value }));
  } catch (err) {
    toasts.error(err instanceof Error ? err.message : String(err));
  } finally {
    busy.value = false;
  }
}

// The timer stops by itself at the end of the day, so check now and then while it runs.
/** @type {ReturnType<typeof setInterval> | undefined} */
let poll;
watch(
  () => demo.info?.timer.running,
  (running) => {
    clearInterval(poll);
    if (running) poll = setInterval(() => demo.load({ force: true }).catch(() => {}), 15_000);
  },
  { immediate: true },
);
onBeforeUnmount(() => clearInterval(poll));
</script>

<template>
  <section v-if="demo.info" class="card stack demo-timer" aria-labelledby="demo-timer-title" data-testid="demo-timer">
    <h3 id="demo-timer-title"><Timer :size="18" aria-hidden="true" /> Demo timer</h3>
    <p class="muted">
      Runs today's event by itself: it keeps cars in line, starts and finishes them and adds
      cones, through the same screens volunteers use. Open the results, announcer or a phone to
      watch, or work the Time Keeper and queue pages alongside it.
    </p>
    <p role="status" data-testid="demo-timer-status">{{ timerText(demo.info.timer) }}</p>
    <div class="row">
      <label class="speed">
        Speed
        <select v-model.number="speed" :disabled="busy">
          <option v-for="s in DEMO_SPEEDS" :key="s" :value="s">{{ s }}×</option>
        </select>
      </label>
      <button
        v-if="!demo.info.timer.running"
        class="btn btn-primary"
        type="button"
        :disabled="busy"
        @click="set(true)"
      >
        <Play :size="18" aria-hidden="true" /> Start the demo timer
      </button>
      <template v-else>
        <button class="btn" type="button" :disabled="busy" @click="set(true)">Change speed</button>
        <button class="btn" type="button" :disabled="busy" @click="set(false)">
          <Square :size="18" aria-hidden="true" /> Stop
        </button>
      </template>
    </div>
  </section>
</template>

<style scoped>
.demo-timer h3 {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  font-size: var(--font-size-3);
}
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}
.speed {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
}
</style>
