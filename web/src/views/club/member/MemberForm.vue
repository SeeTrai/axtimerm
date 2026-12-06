<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- The fields of one member: used by the New member dialog and the member page. It edits the
     `form` object it is given (from memberForm.js); the parent saves it. -->
<script setup>
import { Plus, Trash2 } from '@lucide/vue';
import { ref } from 'vue';
import * as membersApi from '../../../api/members.js';
import FormField from '../../../components/FormField.vue';
import { blankAddress, blankCar, blankPhone } from '../../../memberForm.js';

const props = defineProps({
  /** @type {import('vue').PropType<import('../../../memberForm.js').MemberForm>} */
  form: { type: Object, required: true },
  /** Field errors keyed like the API's (`email`, `cars.0.year`). */
  fields: { type: Object, default: () => ({}) },
  clubId: { type: Number, required: true },
  /** The member being edited, so their own number doesn't count as taken. */
  memberId: { type: Number, default: undefined },
});

/** @param {string} key */
const err = (key) => /** @type {Record<string, string>} */ (props.fields)[key] ?? '';

// Warn (don't block) when the car number is already someone's dedicated number.
const numberNote = ref('');
async function checkNumber() {
  numberNote.value = '';
  const number = props.form.dedicatedNumber.trim();
  if (number === '') return;
  try {
    const res = await membersApi.numberInUse(props.clubId, {
      number,
      className: props.form.dedicatedClass,
      exceptId: props.memberId,
    });
    const [first] = res.items;
    if (first) {
      numberNote.value = `${number} is already ${first.firstName} ${first.lastName}’s number${
        res.uniquePerClass ? ` in ${first.dedicatedClass}` : ''
      }`;
    }
  } catch {
    // Only a hint; a failed check shouldn't get in the way.
  }
}
</script>

<template>
  <div class="member-form stack">
    <fieldset>
      <legend>Driver</legend>
      <div class="grid">
        <FormField v-model="form.firstName" label="First name" :error="err('firstName')" autocomplete="off" required />
        <FormField v-model="form.lastName" label="Last name" :error="err('lastName')" autocomplete="off" required />
        <FormField
          v-model="form.dedicatedNumber"
          label="Car number"
          :error="err('dedicatedNumber')"
          :hint="numberNote || 'Their usual number, if they keep one'"
          @focusout="checkNumber"
        />
        <FormField v-model="form.dedicatedClass" label="Usual class" :error="err('dedicatedClass')" @focusout="checkNumber" />
      </div>
    </fieldset>

    <fieldset>
      <legend>Membership</legend>
      <div class="grid">
        <label class="check">
          <input v-model="form.isMember" type="checkbox" />
          Club member
        </label>
        <FormField v-model="form.clubMemberNo" label="Member number" :error="err('clubMemberNo')" />
        <FormField
          v-model="form.membershipExpiresOn"
          label="Membership expires"
          type="date"
          :error="err('membershipExpiresOn')"
        />
        <FormField v-model="form.region" label="Region" :error="err('region')" />
      </div>
    </fieldset>

    <fieldset>
      <legend>Contact</legend>
      <div class="grid">
        <FormField v-model="form.email" label="Email" type="email" :error="err('email')" autocomplete="off" />
      </div>

      <div v-for="(phone, i) in form.contact.phones" :key="`phone-${i}`" class="row" data-testid="phone-row">
        <FormField v-model="phone.label" :label="`Phone ${i + 1} label`" :error="err(`contact.phones.${i}.label`)" />
        <FormField
          v-model="phone.number"
          :label="`Phone ${i + 1} number`"
          type="tel"
          :error="err(`contact.phones.${i}.number`)"
        />
        <button class="icon-btn" type="button" :aria-label="`Remove phone ${i + 1}`" @click="form.contact.phones.splice(i, 1)">
          <Trash2 :size="16" aria-hidden="true" />
        </button>
      </div>
      <button
        v-if="form.contact.phones.length < 5"
        class="btn"
        type="button"
        @click="form.contact.phones.push(blankPhone())"
      >
        <Plus :size="18" aria-hidden="true" /> Add phone
      </button>

      <div v-for="(address, i) in form.contact.addresses" :key="`address-${i}`" class="address" data-testid="address">
        <div class="grid">
          <FormField v-model="address.label" :label="`Address ${i + 1} label`" :error="err(`contact.addresses.${i}.label`)" />
          <FormField v-model="address.street" :label="`Address ${i + 1} street`" :error="err(`contact.addresses.${i}.street`)" />
          <FormField v-model="address.city" :label="`Address ${i + 1} city`" :error="err(`contact.addresses.${i}.city`)" />
          <FormField v-model="address.region" :label="`Address ${i + 1} state or province`" :error="err(`contact.addresses.${i}.region`)" />
          <FormField v-model="address.postalCode" :label="`Address ${i + 1} postal code`" :error="err(`contact.addresses.${i}.postalCode`)" />
          <FormField v-model="address.country" :label="`Address ${i + 1} country`" :error="err(`contact.addresses.${i}.country`)" />
        </div>
        <button class="btn" type="button" @click="form.contact.addresses.splice(i, 1)">
          <Trash2 :size="18" aria-hidden="true" /> Remove address {{ i + 1 }}
        </button>
      </div>
      <button
        v-if="form.contact.addresses.length < 5"
        class="btn"
        type="button"
        @click="form.contact.addresses.push(blankAddress())"
      >
        <Plus :size="18" aria-hidden="true" /> Add address
      </button>

      <label class="notes">
        <span>Notes</span>
        <textarea
          v-model="form.contact.notes"
          rows="3"
          maxlength="2000"
          :aria-invalid="err('contact.notes') ? 'true' : undefined"
        />
        <span v-if="err('contact.notes')" class="field-error">{{ err('contact.notes') }}</span>
      </label>
    </fieldset>

    <fieldset>
      <legend>Cars</legend>
      <p v-if="form.cars.length === 0" class="muted">No cars yet.</p>
      <div v-for="(car, i) in form.cars" :key="`car-${i}`" class="row car" data-testid="car-row">
        <FormField v-model="car.year" :label="`Car ${i + 1} year`" :error="err(`cars.${i}.year`)" />
        <FormField v-model="car.make" :label="`Car ${i + 1} make`" :error="err(`cars.${i}.make`)" />
        <FormField v-model="car.model" :label="`Car ${i + 1} model`" :error="err(`cars.${i}.model`)" />
        <FormField v-model="car.color" :label="`Car ${i + 1} color`" :error="err(`cars.${i}.color`)" />
        <button class="icon-btn" type="button" :aria-label="`Remove car ${i + 1}`" @click="form.cars.splice(i, 1)">
          <Trash2 :size="16" aria-hidden="true" />
        </button>
      </div>
      <button v-if="form.cars.length < 20" class="btn" type="button" @click="form.cars.push(blankCar())">
        <Plus :size="18" aria-hidden="true" /> Add car
      </button>
    </fieldset>
  </div>
</template>

<style scoped>
.field-error {
  color: var(--color-danger);
  font-size: var(--font-size-1);
}
fieldset {
  display: grid;
  gap: var(--space-3);
  border: 0;
  padding: 0;
  margin: 0;
}
fieldset > .btn {
  justify-self: start;
}
legend {
  font-weight: 600;
  font-size: var(--font-size-3);
  margin-bottom: var(--space-2);
}
.grid {
  display: grid;
  gap: var(--space-3);
  grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr));
}
.row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: flex-end;
}
.row > .field {
  flex: 1 1 8rem;
  min-width: 0;
}
.row .icon-btn {
  margin-bottom: var(--space-1);
}
/* Fields line up at the top of a row whose neighbour has a hint, and inputs fill their cell
   instead of keeping the browser's default width. */
.member-form :deep(.field) {
  align-content: start;
}
.member-form :deep(.field input) {
  width: 100%;
  min-width: 0;
}
.address {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
  padding-top: var(--space-2);
  border-top: var(--border-width) solid var(--color-border);
}
.address .grid {
  width: 100%;
}
.check {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  font-weight: 600;
  min-height: var(--tap-target);
}
.notes {
  display: grid;
  gap: var(--space-1);
  font-weight: 600;
}
.notes textarea {
  padding: var(--space-2) var(--space-3);
  border: var(--border-width) solid var(--color-border);
  border-radius: var(--radius-1);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-weight: normal;
}
</style>
