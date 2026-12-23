<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink, type RouteLocationRaw } from 'vue-router'

const props = withDefaults(
  defineProps<{
    type?: 'button' | 'submit'
    variant?: 'primary' | 'secondary'
    loading?: boolean
    disabled?: boolean
    block?: boolean
    /** Render as a link to this route instead of a button. */
    to?: RouteLocationRaw
    /** Render as a link out of the app, to this address, instead of a button. */
    href?: string
  }>(),
  {
    type: 'button',
    variant: 'primary',
    loading: false,
    disabled: false,
    block: false,
    to: undefined,
    href: undefined,
  },
)

const classes = computed(() => [`button--${props.variant}`, { 'button--block': props.block }])
</script>

<template>
  <RouterLink v-if="to !== undefined" :to="to" class="button" :class="classes">
    <slot />
  </RouterLink>
  <!-- Without telling the other site which page of Montana it came from. -->
  <a v-else-if="href !== undefined" :href="href" class="button" :class="classes" rel="noreferrer">
    <slot />
  </a>
  <button
    v-else
    :type="type"
    class="button"
    :class="classes"
    :disabled="disabled || loading"
    :aria-busy="loading ? 'true' : undefined"
  >
    <span v-if="loading" class="button__spinner" aria-hidden="true" />
    <slot />
  </button>
</template>

<style scoped>
.button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  min-height: var(--touch-target);
  padding: var(--space-2) var(--space-6);
  border: 2px solid var(--color-primary);
  border-radius: var(--radius);
  font: inherit;
  font-weight: 700;
  /* For a label too long for one line on a narrow phone. */
  text-align: center;
  text-decoration: none;
  cursor: pointer;
  touch-action: manipulation;
}

.button--primary {
  background: var(--color-primary);
  color: var(--color-on-primary);
}

.button--primary:hover:not(:disabled) {
  background: var(--color-primary-strong);
}

.button--secondary {
  background: var(--color-background);
  color: var(--color-primary-strong);
}

.button--block {
  width: 100%;
}

.button:disabled {
  cursor: not-allowed;
  opacity: 0.7;
}

.button__spinner {
  width: 1rem;
  height: 1rem;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
