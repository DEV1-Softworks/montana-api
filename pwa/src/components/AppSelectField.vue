<script setup lang="ts">
import { computed, useId } from 'vue'

/** A labelled list to pick one code from; null until something is picked. */
const model = defineModel<number | null>({ required: true })

const props = withDefaults(
  defineProps<{
    label: string
    options: readonly { value: number; label: string }[]
    /** Shown while nothing is picked. */
    placeholder?: string
    error?: string
    hint?: string
    required?: boolean
  }>(),
  {
    placeholder: 'Elige una opción',
    error: '',
    hint: '',
    required: false,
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
    <select
      :id="id"
      v-model="model"
      class="field__input"
      :class="{ 'field__input--invalid': error }"
      :required="required"
      :aria-invalid="error ? 'true' : undefined"
      :aria-describedby="describedBy"
    >
      <option :value="null" disabled>{{ placeholder }}</option>
      <option v-for="option in options" :key="option.value" :value="option.value">
        {{ option.label }}
      </option>
    </select>
    <p v-if="error" :id="errorId" class="field__error">
      {{ error }}
    </p>
    <p v-else-if="hint" :id="hintId" class="field__hint">
      {{ hint }}
    </p>
  </div>
</template>
