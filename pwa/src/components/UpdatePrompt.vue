<script setup lang="ts">
import { useRegisterSW } from 'virtual:pwa-register/vue'
import { onBeforeUnmount } from 'vue'
import AppButton from './AppButton.vue'

/** Check for a new version once an hour while the app stays open. */
const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000

let updateTimer: ReturnType<typeof setInterval> | undefined

const { needRefresh, offlineReady, updateServiceWorker } = useRegisterSW({
  immediate: true,
  onRegisteredSW(_swUrl, registration) {
    if (registration) {
      updateTimer = setInterval(() => void registration.update(), UPDATE_CHECK_INTERVAL_MS)
    }
  },
})

onBeforeUnmount(() => clearInterval(updateTimer))

function close(): void {
  needRefresh.value = false
  offlineReady.value = false
}
</script>

<template>
  <div v-if="needRefresh || offlineReady" class="toast" role="status">
    <p v-if="needRefresh">Hay una versión nueva de Montana.</p>
    <p v-else>Montana ya está lista para usarse sin conexión.</p>
    <div class="toast__actions">
      <AppButton v-if="needRefresh" @click="updateServiceWorker(true)"> Actualizar </AppButton>
      <AppButton variant="secondary" @click="close">
        {{ needRefresh ? 'Después' : 'Entendido' }}
      </AppButton>
    </div>
  </div>
</template>

<style scoped>
/*
 * Stays at the bottom of the screen, but with a place of its own after the
 * page: scrolling to the end brings everything out from under it. Fixed, it
 * would cover the end of the page, such as a form's button, for good.
 */
.toast {
  position: sticky;
  bottom: calc(var(--space-4) + var(--safe-bottom));
  z-index: 20;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  width: calc(100% - 2 * var(--space-4));
  max-width: var(--content-width);
  margin: 0 auto calc(var(--space-4) + var(--safe-bottom));
  padding: var(--space-3) var(--space-4);
  border-radius: var(--radius);
  background: var(--color-text);
  color: var(--color-background);
  box-shadow: 0 4px 16px rgb(0 0 0 / 0.25);
}

/* Beside the buttons when both fit, so it takes little of a small screen. */
.toast p {
  flex: 1 1 8rem;
}

.toast__actions {
  display: flex;
  gap: var(--space-2);
}

/* Moving to a field or button with the keyboard scrolls it clear of the notice. */
:global(html:has(.toast)) {
  scroll-padding-bottom: 10rem;
}
</style>
