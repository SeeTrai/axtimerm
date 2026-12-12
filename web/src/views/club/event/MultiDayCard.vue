<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Event setup's Multi-day card (phase-14): the days this event belongs to, their shared name,
     linking it after an earlier event, and unlinking it. -->
<script setup>
import { computed, ref, watch } from 'vue';
import { ApiError } from '../../../api/client.js';
import * as eventsApi from '../../../api/events.js';
import FormField from '../../../components/FormField.vue';
import SelectField from '../../../components/SelectField.vue';
import { formatEventDate } from '../../../eventForm.js';
import { linkCandidates } from '../../../multiDay.js';
import { useConfirmStore } from '../../../stores/confirm.js';
import { useToastsStore } from '../../../stores/toasts.js';

const props = defineProps({
  /** @type {import('vue').PropType<import('../../../api/events.js').Event>} */
  event: { type: Object, required: true },
  clubShort: { type: String, required: true },
});

const confirm = useConfirmStore();
const toasts = useToastsStore();

/** @type {import('vue').Ref<import('../../../api/events.js').MultiDay | null>} */
const multiDay = ref(null);
/** @type {import('vue').Ref<import('../../../api/events.js').Event[]>} */
const candidates = ref([]);
const name = ref('');
const previousId = ref('');
const busy = ref(false);
/** @type {import('vue').Ref<Record<string, string>>} */
const fieldErrors = ref({});

async function load() {
  const [{ multiDay: found }, { items }] = await Promise.all([
    eventsApi.getEvent(props.event.id),
    eventsApi.listEvents(props.event.clubId, { seasonId: props.event.seasonId }),
  ]);
  multiDay.value = found;
  name.value = found?.name ?? '';
  candidates.value = linkCandidates(props.event, items);
  previousId.value = candidates.value[0] ? String(candidates.value[0].id) : '';
}
// Season and date decide which events can be linked, and setup can change both without
// leaving the page.
watch(
  () => [props.event.id, props.event.seasonId, props.event.date],
  () => load().catch((err) => toasts.error(err)),
  { immediate: true },
);

const myDay = computed(
  () => multiDay.value?.days.find((d) => d.eventId === props.event.id)?.dayNumber ?? 0,
);
const options = computed(() =>
  candidates.value.map((e) => ({ value: String(e.id), label: `${e.name}, ${formatEventDate(e.date)}` })),
);

/** @param {() => Promise<void>} work */
async function run(work) {
  busy.value = true;
  fieldErrors.value = {};
  try {
    await work();
  } catch (err) {
    if (err instanceof ApiError && err.fields) fieldErrors.value = err.fields;
    else toasts.error(err);
  } finally {
    busy.value = false;
  }
}

const link = () =>
  run(async () => {
    multiDay.value = (
      await eventsApi.linkDay(props.event.id, { previousEventId: Number(previousId.value) })
    ).multiDay;
    name.value = multiDay.value.name;
    toasts.success('Linked as the next day');
  });

const POINTS_OPTIONS = [
  { value: 'combined', label: 'Once, from the combined results' },
  { value: 'each_day', label: 'Each day on its own' },
];
const MISSING_OPTIONS = [
  { value: 'unranked', label: 'Listed without a place' },
  { value: 'after', label: 'Placed after drivers with every day' },
];
const pointsHint = computed(() =>
  multiDay.value?.pointsFrom === 'each_day'
    ? 'Every day is its own points event; the combined results are for show.'
    : `The whole event is one points event, scored on the last day from the combined places, and named “${multiDay.value?.name}” in the standings. Earlier days don’t count on their own.`,
);

/** @param {{ pointsFrom?: string, missingDay?: string }} changes */
const saveRules = (changes) =>
  run(async () => {
    multiDay.value = (await eventsApi.updateMultiDay(props.event.id, changes)).multiDay;
    toasts.success('Saved');
  });

const saveName = () =>
  run(async () => {
    multiDay.value = (await eventsApi.updateMultiDay(props.event.id, { name: name.value.trim() }))
      .multiDay;
    toasts.success('Name saved');
  });

async function unlink() {
  const ok = await confirm.ask({
    title: 'Unlink this day?',
    message:
      'This day’s own results stay as they are. The combined results leave it out, and entries on the next day are linked to the day before this one instead.',
    confirmLabel: 'Unlink day',
    danger: true,
  });
  if (!ok) return;
  await run(async () => {
    const res = await eventsApi.unlinkDay(props.event.id);
    toasts.success(
      res.linksChanged > 0 ? `Unlinked; ${res.linksChanged} entry links changed` : 'Unlinked',
    );
    await load();
  });
}
</script>

<template>
  <section class="stack card" data-testid="multi-day-card">
    <h2>Multi-day event</h2>
    <template v-if="multiDay">
      <p class="muted">
        Day {{ myDay }} of {{ multiDay.days.length }}.
      </p>
      <p class="muted" data-testid="multi-day-not-yet">
        Combined results, which add up each driver’s best from every day, are on the results page of day 2 and later.
      </p>
      <ol class="days">
        <li v-for="d in multiDay.days" :key="d.eventId">
          <RouterLink v-if="d.eventId !== event.id" :to="`/c/${clubShort}/events/${d.eventId}`">{{ d.name }}</RouterLink>
          <strong v-else>{{ d.name }}</strong>, {{ formatEventDate(d.date) }}
        </li>
      </ol>
      <form class="form" novalidate @submit.prevent="saveName">
        <FormField v-model="name" label="Name of the whole event" :error="fieldErrors.name" />
        <div class="form-actions">
          <button class="btn btn-primary" type="submit" :disabled="busy || name.trim() === multiDay.name">Save name</button>
          <button class="btn" type="button" :disabled="busy" @click="unlink">Unlink this day</button>
        </div>
      </form>
      <div class="form" data-testid="multi-day-rules">
        <SelectField
          :model-value="multiDay.pointsFrom"
          label="Season points"
          :options="POINTS_OPTIONS"
          :disabled="busy"
          @update:model-value="(v) => saveRules({ pointsFrom: v })"
        />
        <p class="muted small">{{ pointsHint }}</p>
        <SelectField
          :model-value="multiDay.missingDay"
          label="Drivers missing a day"
          :options="MISSING_OPTIONS"
          :disabled="busy"
          @update:model-value="(v) => saveRules({ missingDay: v })"
        />
      </div>
    </template>
    <template v-else>
      <p class="muted">
        Running over more than one day? Use Add next day on the event home, or link this event as the next day after an
        earlier event of the same season.
      </p>
      <form v-if="options.length > 0" class="form" novalidate @submit.prevent="link">
        <SelectField v-model="previousId" label="Next day after" :options="options" :error="fieldErrors.previousEventId" />
        <div class="form-actions">
          <button class="btn" type="submit" :disabled="busy || previousId === ''">Link as next day</button>
        </div>
      </form>
    </template>
  </section>
</template>

<style scoped>
h2 {
  font-size: var(--font-size-3);
}
.days {
  display: grid;
  gap: var(--space-1);
  padding-left: var(--space-5);
  margin: 0;
}
</style>
