<script setup lang="ts">
import { watch } from 'vue'
import { RouterView, useRoute, useRouter } from 'vue-router'
import ConnectionStatus from '@/components/ConnectionStatus.vue'
import UpdatePrompt from '@/components/UpdatePrompt.vue'
import { useAuthStore } from '@/stores/auth'

const auth = useAuthStore()
const route = useRoute()
const router = useRouter()

// Leave signed-in screens as soon as the session ends: the user signed out,
// or the API rejected the saved token.
watch(
  () => auth.isAuthenticated,
  (signedIn) => {
    if (!signedIn && route.meta.requiresAuth) {
      void router.replace({ name: 'login' })
    }
  },
)
</script>

<template>
  <ConnectionStatus />
  <main>
    <RouterView />
  </main>
  <UpdatePrompt />
</template>
