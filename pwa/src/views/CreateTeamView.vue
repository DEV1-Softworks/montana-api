<script setup lang="ts">
import { reactive, ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { createTeam } from '@/api/teams'
import AppAlert from '@/components/AppAlert.vue'
import AppButton from '@/components/AppButton.vue'
import AppTextField from '@/components/AppTextField.vue'
import { isOnline } from '@/lib/connectivity'
import { calendarDate, formatDate } from '@/lib/format'
import { enqueue } from '@/lib/outbox'

/** The longest name the API takes. */
const MAX_NAME_LENGTH = 255

const router = useRouter()

const today = calendarDate()
// Most teams are created the day they are founded; the captain can change it.
const form = reactive({ teamName: '', foundationDate: today })
const fieldErrors = ref<Record<string, string>>({})
const submitting = ref(false)

function validate(): boolean {
  const errors: Record<string, string> = {}

  if (form.teamName === '') {
    errors.teamName = 'Escribe el nombre del equipo.'
  } else if (form.teamName.length > MAX_NAME_LENGTH) {
    errors.teamName = `El nombre puede tener hasta ${MAX_NAME_LENGTH} caracteres.`
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.foundationDate) || !formatDate(form.foundationDate)) {
    errors.foundationDate = 'Elige la fecha de fundación.'
  } else if (form.foundationDate > today) {
    errors.foundationDate = 'La fecha de fundación no puede ser futura.'
  }

  fieldErrors.value = errors

  return Object.keys(errors).length === 0
}

/**
 * The team is created through the outbox like any change, so it works
 * without signal: home lists it as waiting to be sent, and links to it once
 * the API has created it.
 */
async function submit(): Promise<void> {
  form.teamName = form.teamName.trim()

  if (submitting.value || !validate()) {
    return
  }

  submitting.value = true

  try {
    await enqueue(createTeam({ team_name: form.teamName, foundation_date: form.foundationDate }))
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
      <h1 class="page__title">Crear equipo</h1>
      <p class="page__intro">Serás su capitán: después podrás agregar a sus jugadores.</p>
    </header>

    <AppAlert v-if="!isOnline" tone="info">
      Sin señal: el equipo se creará en cuanto vuelva la conexión.
    </AppAlert>

    <form class="stack" novalidate @submit.prevent="submit">
      <AppTextField
        v-model="form.teamName"
        label="Nombre del equipo"
        required
        :error="fieldErrors.teamName"
      />
      <AppTextField
        v-model="form.foundationDate"
        label="Fecha de fundación"
        type="date"
        :max="today"
        required
        :error="fieldErrors.foundationDate"
      />

      <AppButton type="submit" block :loading="submitting">Crear equipo</AppButton>
    </form>
  </section>
</template>
