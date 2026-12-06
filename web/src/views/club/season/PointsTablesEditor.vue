<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- Points by finishing position, one table for class results and one for PAX. -->
<script setup>
import { Minus, Plus } from '@lucide/vue';
import { computed, reactive, watch } from 'vue';
import { replacePointsTables } from '../../../api/seasons.js';
import { USUAL_POINTS } from '../../../seasonForm.js';
import { useToastsStore } from '../../../stores/toasts.js';

const props = defineProps({
  seasonId: { type: Number, required: true },
  /** @type {import('vue').PropType<import('../../../api/seasons.js').PointsTables>} */
  tables: { type: Object, required: true },
});
const emit = defineEmits(['saved']);
const toasts = useToastsStore();

const BOARDS = /** @type {const} */ ([
  { key: 'class', title: 'Class points' },
  { key: 'pax', title: 'PAX points' },
]);

/** Positions as typed text, so a half-typed number doesn't jump around. */
const draft = reactive({ class: /** @type {string[]} */ ([]), pax: /** @type {string[]} */ ([]) });
const state = reactive({ saved: '', busy: false, error: '' });
function reset() {
  draft.class = props.tables.class.map(String);
  draft.pax = props.tables.pax.map(String);
  state.saved = JSON.stringify(draft);
}
watch(() => props.tables, reset, { immediate: true });
const dirty = computed(() => JSON.stringify(draft) !== state.saved);

/** @param {'class' | 'pax'} board */
const useUsual = (board) => {
  draft[board] = USUAL_POINTS.map(String);
};

async function save() {
  state.error = '';
  const bad = [...draft.class, ...draft.pax].some((text) => !/^\d+$/.test(text.trim()));
  if (bad) {
    state.error = 'Points must be whole numbers';
    return;
  }
  state.busy = true;
  try {
    const { pointsTables } = await replacePointsTables(props.seasonId, {
      class: draft.class.map(Number),
      pax: draft.pax.map(Number),
    });
    emit('saved', pointsTables);
    toasts.success('Points tables saved');
  } catch (err) {
    state.error = err instanceof Error ? err.message : String(err);
  } finally {
    state.busy = false;
  }
}
</script>

<template>
  <div class="stack">
    <p v-if="state.error" class="alert" role="alert">{{ state.error }}</p>
    <div class="boards">
      <fieldset v-for="board in BOARDS" :key="board.key" class="board" :disabled="state.busy" :data-testid="`points-${board.key}`">
        <legend>{{ board.title }}</legend>
        <ol v-if="draft[board.key].length > 0" class="positions">
          <li v-for="(_, i) in draft[board.key]" :key="i">
            <label>
              <span class="pos">{{ i + 1 }}.</span>
              <input
                v-model="draft[board.key][i]"
                inputmode="numeric"
                :aria-label="`${board.title}, position ${i + 1}`"
              />
            </label>
          </li>
        </ol>
        <p v-else class="muted">No points yet.</p>
        <div class="board-actions">
          <button class="btn" type="button" @click="draft[board.key].push('0')">
            <Plus :size="16" aria-hidden="true" /> Position
          </button>
          <button class="btn" type="button" :disabled="draft[board.key].length === 0" @click="draft[board.key].pop()">
            <Minus :size="16" aria-hidden="true" /> Last
          </button>
          <button class="btn-link" type="button" @click="useUsual(board.key)">Use 20, 17, 15 … 1</button>
        </div>
      </fieldset>
    </div>
    <div class="form-actions">
      <span v-if="dirty" class="muted">Unsaved changes</span>
      <button class="btn btn-primary" type="button" :disabled="state.busy || !dirty" @click="save">
        Save points tables
      </button>
    </div>
  </div>
</template>

<style scoped>
.boards {
  display: grid;
  gap: var(--space-4);
  grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
}
.board {
  display: grid;
  gap: var(--space-2);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-2);
  padding: var(--space-3);
}
.board legend {
  font-weight: 600;
  padding: 0 var(--space-1);
}
.positions {
  display: grid;
  gap: var(--space-1);
  grid-template-columns: repeat(auto-fill, minmax(6rem, 1fr));
  list-style: none;
  padding: 0;
  margin: 0;
}
.positions label {
  display: flex;
  gap: var(--space-1);
  align-items: center;
}
.pos {
  min-width: 2rem;
  text-align: right;
  color: var(--color-text-muted);
}
.positions input {
  width: 4rem;
  min-height: var(--tap-target);
  padding: var(--space-1) var(--space-2);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  background: var(--color-surface);
  color: var(--color-text);
}
.board-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}
</style>
