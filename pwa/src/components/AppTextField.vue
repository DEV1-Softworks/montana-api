<script setup lang="ts">
import { computed, useId } from 'vue'

const model = defineModel<string>({ required: true })

const props = withDefaults(
  defineProps<{
    label: string
    type?: 'text' | 'email' | 'password' | 'tel' | 'date' | 'time' | 'url'
    autocomplete?: string
    inputmode?: 'text' | 'email' | 'tel' | 'numeric' | 'url'
    error?: string
    hint?: string
    required?: boolean
    /** Latest date a date field offers, "2026-12-05". */
    max?: string
  }>(),
  {
    type: 'text',
    autocomplete: 'off',
    inputmode: undefined,
    error: '',
    hint: '',
    required: false,
    max: undefined,
  },
)

const id = useId()
const errorId = `${id}-error`
const hintId = `${id}-hint`

const describedBy = computed(() => {
  if (props.error) {
    return errorId
  }

  return props.hint ? hintId : undefined
})
</script>

<template>
  <div class="field">
    <label :for="id" class="field__label">
      {{ label }}
    </label>
    <input
      :id="id"
      v-model="model"
      class="field__input"
      :class="{ 'field__input--invalid': error }"
      :type="type"
      :autocomplete="autocomplete"
      :inputmode="inputmode"
      :required="required"
      :max="max"
      :aria-invalid="error ? 'true' : undefined"
      :aria-describedby="describedBy"
    />
    <p v-if="error" :id="errorId" class="field__error">
      {{ error }}
    </p>
    <p v-else-if="hint" :id="hintId" class="field__hint">
      {{ hint }}
    </p>
  </div>
</template>
