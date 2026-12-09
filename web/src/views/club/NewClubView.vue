<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<script setup>
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { ApiError } from '../../api/client.js';
import { createClub } from '../../api/clubs.js';
import { fromClubForm, toClubForm } from '../../clubForm.js';
import ClubForm from '../../components/ClubForm.vue';
import PageHeader from '../../components/PageHeader.vue';
import { useClubsStore } from '../../stores/clubs.js';

const router = useRouter();
const clubs = useClubsStore();
const form = ref(toClubForm());
const busy = ref(false);
const error = ref('');
/** @type {import('vue').Ref<Record<string, string>>} */
const fields = ref({});

async function save() {
  error.value = '';
  const { body, fields: problems } = fromClubForm(form.value);
  fields.value = problems;
  if (Object.keys(problems).length > 0) return;
  busy.value = true;
  try {
    const { club } = await createClub(body);
    await clubs.load({ force: true });
    await router.push({ name: 'club-home', params: { clubShort: club.shortName } });
  } catch (err) {
    if (err instanceof ApiError && err.fields) fields.value = err.fields;
    error.value = err instanceof Error ? err.message : String(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="stack">
    <PageHeader
      title="Add a club"
      description="One install can host several clubs. Each has its own members, seasons, events and users. After adding it, add a Club Admin from the club’s Users page."
    />
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <div class="card new-club">
      <ClubForm v-model="form" :fields="fields" :busy="busy" submit-label="Add club" @submit="save">
        <template #actions>
          <RouterLink class="btn" to="/">Cancel</RouterLink>
        </template>
      </ClubForm>
    </div>
  </section>
</template>

<style scoped>
/* UI redesign step 17: the form in a card of a readable width, like club settings. */
.new-club {
  max-width: 44rem;
}
</style>
