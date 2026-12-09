<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- One club's backups on live.axti.me (phase-10 P10.6): send one up, download, restore or delete.
     A restore is confirmed on the Backups page itself, like a local one. -->
<script setup>
import { CloudUpload, Download, Trash2 } from '@lucide/vue';
import { onMounted, ref } from 'vue';
import { ApiError } from '../api/client.js';
import * as cloudApi from '../api/cloudBackups.js';
import { sizeText } from '../backups.js';
import { useConfirmStore } from '../stores/confirm.js';
import { useToastsStore } from '../stores/toasts.js';

const props = defineProps({
  club: { type: Object, required: true },
  busy: { type: Boolean, default: false },
});
// `sent`: a send was tried; it makes a local backup first, so the page's own list changes too.
const emit = defineEmits(['restore', 'sent']);

const toasts = useToastsStore();
const confirm = useConfirmStore();
/** @type {import('vue').Ref<import('../api/cloudBackups.js').CloudBackup[]>} */
const items = ref([]);
const uploadProblem = ref(/** @type {string | null} */ (null));
const noKey = ref(false);
const error = ref('');
const loading = ref(true);
const sending = ref(false);
const label = ref('');

const when = (/** @type {string} */ iso) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const res = await cloudApi.listCloudBackups(props.club.id);
    items.value = res.items;
    uploadProblem.value = res.uploadProblem;
    noKey.value = false;
  } catch (err) {
    noKey.value = err instanceof ApiError && err.status === 409;
    error.value = noKey.value ? '' : err instanceof Error ? err.message : String(err);
  } finally {
    loading.value = false;
  }
}
onMounted(load);
defineExpose({ load });

async function send() {
  sending.value = true;
  try {
    await cloudApi.sendCloudBackup(props.club.id, label.value.trim());
    label.value = '';
    toasts.success('Backup sent to live.axti.me');
    await load();
  } catch (err) {
    toasts.error(err instanceof Error ? err.message : String(err));
  } finally {
    sending.value = false;
    emit('sent');
  }
}

/** @param {import('../api/cloudBackups.js').CloudBackup} item */
async function remove(item) {
  const ok = await confirm.ask({
    title: 'Delete this cloud backup?',
    message: `${item.label || 'The backup'} from ${when(item.createdAt)} is removed from live.axti.me.`,
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!ok) return;
  try {
    await cloudApi.deleteCloudBackup(props.club.id, item.id);
    await load();
  } catch (err) {
    toasts.error(err instanceof Error ? err.message : String(err));
  }
}
</script>

<template>
  <section class="card stack" :aria-labelledby="`cloud-${club.id}`" data-testid="cloud-backups">
    <h3 :id="`cloud-${club.id}`">{{ club.name }}</h3>
    <p v-if="loading" class="muted">Loading…</p>
    <p v-else-if="noKey" class="muted">
      Save the club key in
      <RouterLink :to="`/c/${club.shortName}/admin/settings`">club settings</RouterLink>
      to keep backups on live.axti.me.
    </p>
    <p v-else-if="error" class="alert" role="alert">{{ error }}</p>
    <template v-else>
      <p v-if="uploadProblem" class="muted" data-testid="cloud-upload-problem">{{ uploadProblem }}</p>
      <form v-else class="row" @submit.prevent="send">
        <label class="visually-hidden" :for="`cloud-label-${club.id}`">Label</label>
        <input :id="`cloud-label-${club.id}`" v-model="label" placeholder="Label (optional)" maxlength="60" />
        <button class="btn btn-primary" type="submit" :disabled="sending || busy">
          <CloudUpload :size="18" aria-hidden="true" /> Send a backup to live.axti.me
        </button>
      </form>
      <p v-if="items.length === 0" class="muted">No cloud backups yet.</p>
      <ul v-else class="cloud-list">
        <li v-for="b in items" :key="b.id">
          <span>
            <strong>{{ b.label || 'Backup' }}</strong>
            <span class="muted"> · {{ when(b.createdAt) }} · {{ sizeText(b.size) }}{{ b.format === 'rm2' ? ' · RM 2.3' : '' }}</span>
          </span>
          <span class="actions">
            <a class="btn" :href="cloudApi.cloudBackupUrl(club.id, b.id)">
              <Download :size="16" aria-hidden="true" /> Download
            </a>
            <button
              v-if="b.format === 'axtbak'"
              class="btn"
              type="button"
              :disabled="busy"
              @click="emit('restore', { clubId: club.id, item: b })"
            >
              Restore
            </button>
            <RouterLink v-else class="btn" to="/import-rm">Import from RM 2</RouterLink>
            <button class="btn" type="button" :aria-label="`Delete ${b.label || 'backup'}`" @click="remove(b)">
              <Trash2 :size="16" aria-hidden="true" />
            </button>
          </span>
        </li>
      </ul>
    </template>
  </section>
</template>

<style scoped>
h3 {
  margin: 0;
  font-size: var(--font-size-3);
}
.row,
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}
.cloud-list {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}
.cloud-list li {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--space-2);
  padding-bottom: var(--space-2);
  border-bottom: var(--border-width) solid var(--color-border);
}
</style>
