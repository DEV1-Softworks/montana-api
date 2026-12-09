<script setup lang="ts">
import { reactive, ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import AppAlert from '@/components/AppAlert.vue'
import AppButton from '@/components/AppButton.vue'
import AppTextField from '@/components/AppTextField.vue'
import { isOnline } from '@/lib/connectivity'
import { errorMessage, firstFieldErrors } from '@/lib/errors'
import { ApiError } from '@/lib/http'
import { useAuthStore } from '@/stores/auth'

const auth = useAuthStore()
const router = useRouter()

const form = reactive({ name: '', email: '', password: '', passwordConfirmation: '' })
const fieldErrors = ref<Record<string, string>>({})
const formError = ref('')
const submitting = ref(false)

/** API field names that differ from the form's. */
const API_FIELDS = { c_password: 'passwordConfirmation' }

/** The API's `User::MIN_PASSWORD_LENGTH`. */
const MIN_PASSWORD_LENGTH = 8

/** Catch obvious mistakes before spending a round trip on a slow connection. */
function validate(): boolean {
  const errors: Record<string, string> = {}

  if (form.name === '') {
    errors.name = 'Escribe tu nombre.'
  }

  if (!form.email.includes('@')) {
    errors.email = 'Escribe un correo electrónico válido.'
  }

  if (form.password === '') {
    errors.password = 'Escribe una contraseña.'
  } else if ([...form.password].length < MIN_PASSWORD_LENGTH) {
    // Spread counts characters, as the API does: an emoji is one, not two.
    errors.password = `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`
  }

  if (form.passwordConfirmation !== form.password) {
    errors.passwordConfirmation = 'Las contraseñas no coinciden.'
  }

  fieldErrors.value = errors

  return Object.keys(errors).length === 0
}

async function submit(): Promise<void> {
  formError.value = ''
  form.name = form.name.trim()
  form.email = form.email.trim()

  if (submitting.value || !validate()) {
    return
  }

  submitting.value = true

  try {
    await auth.register({ ...form })
    await router.replace({ name: 'home' })
  } catch (error) {
    if (error instanceof ApiError && error.status === 400) {
      const errors = firstFieldErrors(error, API_FIELDS)
      // device_id is ours, not the user's: report it as a general error.
      const { device_id: deviceError, ...fields } = errors
      fieldErrors.value = fields
      formError.value = deviceError ?? ''
    } else {
      formError.value = errorMessage(error)
    }
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <section class="page">
    <header class="stack">
      <h1 class="page__title">Crear cuenta</h1>
      <p class="page__intro">Regístrate para organizar tus equipos y seguir tus ligas.</p>
    </header>

    <AppAlert v-if="!isOnline" tone="info"> Necesitas conexión para crear tu cuenta. </AppAlert>

    <form class="stack" novalidate @submit.prevent="submit">
      <AppTextField
        v-model="form.name"
        label="Nombre"
        autocomplete="name"
        required
        :error="fieldErrors.name"
      />
      <AppTextField
        v-model="form.email"
        label="Correo electrónico"
        type="email"
        autocomplete="email"
        inputmode="email"
        hint="No se aceptan correos temporales o desechables."
        required
        :error="fieldErrors.email"
      />
      <AppTextField
        v-model="form.password"
        label="Contraseña"
        type="password"
        autocomplete="new-password"
        :hint="`Al menos ${MIN_PASSWORD_LENGTH} caracteres.`"
        required
        :error="fieldErrors.password"
      />
      <AppTextField
        v-model="form.passwordConfirmation"
        label="Confirma tu contraseña"
        type="password"
        autocomplete="new-password"
        required
        :error="fieldErrors.passwordConfirmation"
      />

      <AppAlert v-if="formError" tone="error">
        {{ formError }}
      </AppAlert>

      <AppButton type="submit" block :loading="submitting">
        {{ submitting ? 'Creando cuenta…' : 'Crear cuenta' }}
      </AppButton>
    </form>

    <p class="muted">
      ¿Ya tienes cuenta?
      <RouterLink :to="{ name: 'login' }"> Inicia sesión </RouterLink>
    </p>
  </section>
</template>
