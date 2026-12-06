<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import {
  CURRENT_USER_KEY,
  fetchCurrentUser,
  profileBeingSaved,
  saveProfile,
  type Profile,
  type ProfileFields,
} from '@/api/profile'
import {
  BLOOD_TYPES,
  GENDERS,
  knownCode,
  MEXICAN_STATES,
  MEXICO,
  STATES_BY_NAME,
} from '@/api/profileCodes'
import AppAlert from '@/components/AppAlert.vue'
import AppButton from '@/components/AppButton.vue'
import AppSelectField from '@/components/AppSelectField.vue'
import AppTextField from '@/components/AppTextField.vue'
import { useAccountResource } from '@/composables/useAccountResource'
import { isOnline } from '@/lib/connectivity'
import { calendarDate, isCalendarDate, mexicanPhone } from '@/lib/format'
import { enqueue, pendingEntries } from '@/lib/outbox'

/** The longest names the API takes. */
const MAX_NAME_LENGTH = 255

const router = useRouter()
const account = useAccountResource(CURRENT_USER_KEY, fetchCurrentUser)

onMounted(() => void account.load())

const today = calendarDate()
const form = reactive({
  firstName: '',
  lastName: '',
  birthDate: '',
  phone: '',
  gender: null as number | null,
  bloodType: null as number | null,
  state: null as number | null,
})
const fieldErrors = ref<Record<string, string>>({})
const submitting = ref(false)
/** The user changed a field: what they typed is never replaced. */
const edited = ref(false)

// The form starts from a change still waiting to be sent, which is newer
// than anything saved, or else from the saved profile.
const startingProfile = computed<Profile | ProfileFields | null>(
  () => profileBeingSaved(pendingEntries.value) ?? account.data.value?.profile ?? null,
)

watch(
  startingProfile,
  (profile) => {
    if (!profile || edited.value) {
      return
    }

    form.firstName = profile.first_name
    form.lastName = profile.last_name
    form.birthDate = profile.birth_date.slice(0, 10)
    form.phone = profile.phone
    form.gender = knownCode(GENDERS, profile.gender)
    form.bloodType = knownCode(BLOOD_TYPES, profile.bloodtype)
    form.state = knownCode(MEXICAN_STATES, profile.state)
  },
  { immediate: true },
)

/** The profile to save, or null after showing what to fix. */
function validated(): ProfileFields | null {
  const errors: Record<string, string> = {}
  const phone = mexicanPhone(form.phone)
  const { gender, bloodType, state } = form

  if (form.firstName === '') {
    errors.firstName = 'Escribe tu nombre.'
  } else if (form.firstName.length > MAX_NAME_LENGTH) {
    errors.firstName = `El nombre puede tener hasta ${MAX_NAME_LENGTH} caracteres.`
  }

  if (form.lastName === '') {
    errors.lastName = 'Escribe tus apellidos.'
  } else if (form.lastName.length > MAX_NAME_LENGTH) {
    errors.lastName = `Los apellidos pueden tener hasta ${MAX_NAME_LENGTH} caracteres.`
  }

  if (!isCalendarDate(form.birthDate)) {
    errors.birthDate = 'Elige tu fecha de nacimiento.'
  } else if (form.birthDate > today) {
    errors.birthDate = 'La fecha de nacimiento no puede ser futura.'
  }

  if (phone === null) {
    errors.phone = 'Escribe tu teléfono a 10 dígitos.'
  }

  if (gender === null) {
    errors.gender = 'Elige tu género.'
  }

  if (bloodType === null) {
    errors.bloodType = 'Elige tu tipo de sangre.'
  }

  if (state === null) {
    errors.state = 'Elige tu estado.'
  }

  fieldErrors.value = errors

  if (
    Object.keys(errors).length > 0 ||
    phone === null ||
    gender === null ||
    bloodType === null ||
    state === null
  ) {
    return null
  }

  return {
    first_name: form.firstName,
    last_name: form.lastName,
    birth_date: form.birthDate,
    phone,
    gender,
    bloodtype: bloodType,
    country: MEXICO,
    state,
  }
}

/**
 * The profile is saved through the outbox like any change, so it works
 * without signal: home shows it at once, waiting to be sent.
 */
async function submit(): Promise<void> {
  form.firstName = form.firstName.trim()
  form.lastName = form.lastName.trim()

  if (submitting.value) {
    return
  }

  const profile = validated()

  if (!profile) {
    return
  }

  submitting.value = true

  try {
    await enqueue(saveProfile(profile))
    await router.replace({ name: 'home' })
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <section class="page">
    <RouterLink :to="{ name: 'home' }" class="back-link">‹ Inicio</RouterLink>

    <header class="stack">
      <h1 class="page__title">Tu perfil</h1>
      <p class="page__intro">Los demás usuarios solo ven tu nombre y apellidos.</p>
    </header>

    <AppAlert v-if="!isOnline" tone="info">
      Sin señal: tu perfil se guardará en cuanto vuelva la conexión.
    </AppAlert>

    <form
      class="stack"
      novalidate
      @submit.prevent="submit"
      @input="edited = true"
      @change="edited = true"
    >
      <AppTextField
        v-model="form.firstName"
        label="Nombre"
        autocomplete="given-name"
        required
        :error="fieldErrors.firstName"
      />
      <AppTextField
        v-model="form.lastName"
        label="Apellidos"
        autocomplete="family-name"
        required
        :error="fieldErrors.lastName"
      />
      <AppTextField
        v-model="form.birthDate"
        label="Fecha de nacimiento"
        type="date"
        :max="today"
        autocomplete="bday"
        required
        :error="fieldErrors.birthDate"
      />
      <AppTextField
        v-model="form.phone"
        label="Teléfono"
        type="tel"
        inputmode="tel"
        autocomplete="tel-national"
        hint="10 dígitos, como 55 1234 5678."
        required
        :error="fieldErrors.phone"
      />
      <AppSelectField
        v-model="form.gender"
        label="Género"
        :options="GENDERS"
        required
        :error="fieldErrors.gender"
      />
      <AppSelectField
        v-model="form.bloodType"
        label="Tipo de sangre"
        :options="BLOOD_TYPES"
        required
        :error="fieldErrors.bloodType"
      />
      <AppSelectField
        v-model="form.state"
        label="Estado donde vives"
        :options="STATES_BY_NAME"
        required
        :error="fieldErrors.state"
      />

      <AppButton type="submit" block :loading="submitting">Guardar perfil</AppButton>
    </form>
  </section>
</template>
