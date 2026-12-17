<script setup lang="ts">
import { ref } from 'vue'
import { RouterLink } from 'vue-router'
import { requestPasswordReset } from '@/api/auth'
import AppAlert from '@/components/AppAlert.vue'
import AppButton from '@/components/AppButton.vue'
import AppTextField from '@/components/AppTextField.vue'
import { isOnline } from '@/lib/connectivity'
import { errorMessage, firstFieldErrors } from '@/lib/errors'
import { ApiError } from '@/lib/http'

const email = ref('')
const emailError = ref('')
const formError = ref('')
const submitting = ref(false)
/** The email the last link was asked for; empty while asking. */
const sentTo = ref('')

async function submit(): Promise<void> {
  formError.value = ''
  emailError.value = ''
  email.value = email.value.trim()

  if (submitting.value) {
    return
  }

  // Catch obvious mistakes before spending a round trip on a slow connection.
  if (!email.value.includes('@')) {
    emailError.value = 'Escribe un correo electrónico válido.'

    return
  }

  submitting.value = true

  try {
    await requestPasswordReset(email.value)
    sentTo.value = email.value
  } catch (error) {
    const fieldError = error instanceof ApiError ? firstFieldErrors(error).email : undefined

    if (fieldError) {
      emailError.value = fieldError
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
      <h1 class="page__title">Recuperar contraseña</h1>
      <p v-if="!sentTo" class="page__intro">
        Escribe el correo de tu cuenta y te enviaremos un enlace para elegir una contraseña nueva.
      </p>
    </header>

    <template v-if="sentTo">
      <!-- The API never says whether the email has an account, so neither does this. -->
      <AppAlert tone="success">
        Revisa tu correo. Si hay una cuenta con {{ sentTo }}, le enviamos un enlace para cambiar la
        contraseña.
      </AppAlert>
      <p class="muted">
        El enlace vence en una hora. Si no te llega, busca en el correo no deseado, o espera un
        minuto y pide otro.
      </p>
      <AppButton variant="secondary" block @click="sentTo = ''">Pedir otro enlace</AppButton>
    </template>

    <template v-else>
      <AppAlert v-if="!isOnline" tone="info">Necesitas conexión para pedir el enlace.</AppAlert>

      <form class="stack" novalidate @submit.prevent="submit">
        <AppTextField
          v-model="email"
          label="Correo electrónico"
          type="email"
          autocomplete="email"
          inputmode="email"
          required
          :error="emailError"
        />

        <AppAlert v-if="formError" tone="error">
          {{ formError }}
        </AppAlert>

        <AppButton type="submit" block :loading="submitting">
          {{ submitting ? 'Enviando…' : 'Enviar enlace' }}
        </AppButton>
      </form>
    </template>

    <p class="muted">
      ¿Ya la recordaste?
      <RouterLink :to="{ name: 'login' }"> Inicia sesión </RouterLink>
    </p>
  </section>
</template>
