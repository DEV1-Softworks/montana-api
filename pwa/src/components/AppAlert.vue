<script setup lang="ts">
withDefaults(defineProps<{ tone?: 'info' | 'success' | 'warning' | 'error' }>(), {
  tone: 'info',
})
</script>

<template>
  <div class="alert" :class="`alert--${tone}`" :role="tone === 'error' ? 'alert' : 'status'">
    <slot />
  </div>
</template>

<style scoped>
.alert {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  border-radius: var(--radius);
  font-weight: 500;
}

.alert--info {
  background: var(--color-info-bg);
  color: var(--color-info-text);
}

.alert--success {
  background: var(--color-success-bg);
  color: var(--color-success-text);
}

.alert--warning {
  background: var(--color-warning-bg);
  color: var(--color-warning-text);
}

.alert--error {
  background: var(--color-error-bg);
  color: var(--color-error-text);
}
</style>
