<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- The club's key for live.axti.me (phase-10 P10.3). The key is only ever sent to RM, never
     shown again: the card says whether one is saved, and can check which club it belongs to. -->
<script setup>
import { onMounted, ref } from 'vue';
import { ApiError } from '../api/client.js';
import * as syncApi from '../api/sync.js';
import { useToastsStore } from '../stores/toasts.js';

const props = defineProps({
  clubId: { type: Number, required: true },
});

const toasts = useToastsStore();
const hasKey = ref(false);
const server = ref('');
const key = ref('');
const busy = ref(false);
const error = ref('');
const result = ref('');

onMounted(async () => {
  try {
    const res = await syncApi.getClubSync(props.clubId);
    hasKey.value = res.hasKey;
    server.value = res.server;
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err);
  }
});

/** @param {string | null} value */
async function save(value) {
  busy.value = true;
  error.value = '';
  result.value = '';
  try {
    const res = await syncApi.setClubKey(props.clubId, value);
    hasKey.value = res.hasKey;
    key.value = '';
    toasts.success(value ? 'Club key saved' : 'Club key removed');
    if (value) await test();
  } catch (err) {
    error.value =
      err instanceof ApiError && err.fields?.key
        ? err.fields.key
        : err instanceof Error
          ? err.message
          : String(err);
  } finally {
    busy.value = false;
  }
}

async function test() {
  busy.value = true;
  result.value = '';
  try {
    const res = await syncApi.testClubKey(props.clubId);
    result.value = res.ok
      ? `The key belongs to ${res.club.name} on ${server.value}.`
      : res.message;
  } catch (err) {
    result.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <form class="form card" novalidate data-testid="live-key" @submit.prevent="save(key.trim())">
    <h2>Live results online</h2>
    <p class="muted">
      With the club key from live.axti.me, an event you publish from its event page also shows
      its results online, so people away from the event can follow along. RM works the same
      without it.
    </p>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p role="status">{{ hasKey ? 'A club key is saved.' : 'No club key yet.' }}</p>
    <div class="field">
      <label for="live-key">{{ hasKey ? 'New club key' : 'Club key' }}</label>
      <input id="live-key" v-model="key" type="password" autocomplete="off" spellcheck="false" />
    </div>
    <p v-if="result" role="status" data-testid="live-key-result">{{ result }}</p>
    <div class="form-actions">
      <button class="btn btn-primary" type="submit" :disabled="busy || key.trim() === ''">Save key</button>
      <button v-if="hasKey" class="btn" type="button" :disabled="busy" @click="test">Check the key</button>
      <button v-if="hasKey" class="btn" type="button" :disabled="busy" @click="save(null)">Remove</button>
    </div>
  </form>
</template>

<style scoped>
.field {
  display: grid;
  gap: var(--space-1);
}
.field label {
  font-weight: 600;
}
</style>
