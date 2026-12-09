<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!--
  Course map viewer (phase 6, P6.5; rm's event_coursemap view). Public. An image map fits the
  screen and zooms with the buttons (and pinch, which phones do anyway); a PDF shows in the
  browser's own viewer, with a link to open it on its own for phones that can't show one inline.
-->
<script setup>
import { Download, ZoomIn, ZoomOut } from '@lucide/vue';
import { computed, ref } from 'vue';
import * as eventsApi from '../../api/events.js';
import EmptyState from '../../components/EmptyState.vue';
import PageHeader from '../../components/PageHeader.vue';
import { useEventPage } from '../../composables/useEventPage.js';

/** Zoom steps, as a multiple of the screen width. */
const STEPS = [1, 1.5, 2, 3, 4];

const { club, event, loading, error } = useEventPage();
const url = computed(() => (event.value ? eventsApi.courseMapUrl(event.value.id) : ''));
const step = ref(0);
const zoom = computed(() => STEPS[step.value]);
</script>

<template>
  <section class="stack">
    <p v-if="club && event"><RouterLink :to="`/c/${club.shortName}/events/${event.id}`">← {{ event.name }}</RouterLink></p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted">Loading…</p>
    <EmptyState v-else-if="!event" title="No event here" text="This event doesn’t exist or was deleted." />
    <EmptyState v-else-if="!event.hasCourseMap" title="No course map yet" text="The course map shows here once an organizer uploads it." />

    <template v-else>
      <PageHeader title="Course map" :description="event.courseDesigner ? `${event.name} · course by ${event.courseDesigner}` : event.name" />
      <div class="tools">
        <template v-if="!event.courseMapIsPdf">
          <button class="btn" type="button" :disabled="step === 0" @click="step--"><ZoomOut :size="18" aria-hidden="true" /> Zoom out</button>
          <span class="muted small" aria-live="polite">{{ Math.round(zoom * 100) }}%</span>
          <button class="btn" type="button" :disabled="step === STEPS.length - 1" @click="step++"><ZoomIn :size="18" aria-hidden="true" /> Zoom in</button>
        </template>
        <a class="btn" :href="url" target="_blank" rel="noopener"><Download :size="18" aria-hidden="true" /> {{ event.courseMapIsPdf ? 'Open the PDF' : 'Open the image' }}</a>
      </div>
      <iframe v-if="event.courseMapIsPdf" class="pdf" :src="url" title="Course map (PDF)" data-testid="course-map-pdf" />
      <div v-else class="frame" data-testid="course-map">
        <img :src="url" :style="{ width: `${zoom * 100}%` }" :alt="`Course map for ${event.name}`" />
      </div>
    </template>
  </section>
</template>

<style scoped>
.tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}
.frame {
  overflow: auto;
  max-height: 80vh;
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-2);
  background: var(--color-surface);
}
.frame img {
  display: block;
  max-width: none;
  height: auto;
}
.pdf {
  width: 100%;
  height: 80vh;
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-2);
}
</style>
