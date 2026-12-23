<script setup lang="ts">
import { ref } from 'vue'
import AppButton from './AppButton.vue'

/**
 * The players a captain invited who haven't answered yet, each with a way
 * to take the invitation back. They are not on the team until they accept.
 */
defineProps<{
  invitations: { userId: number; name: string; pending: boolean }[]
}>()
const emit = defineEmits<{ cancel: [userId: number] }>()

/** The invitation whose taking back is waiting for the captain to confirm. */
const confirming = ref<number | null>(null)

function cancel(userId: number): void {
  confirming.value = null
  emit('cancel', userId)
}
</script>

<template>
  <div class="invitations">
    <h3 id="invited-title" class="invitations__title">Invitaciones sin responder</h3>
    <p class="muted">Se unen al equipo cuando aceptan.</p>
    <ul class="list" aria-labelledby="invited-title">
      <li v-for="{ userId, name, pending } in invitations" :key="userId" class="list__item">
        <div class="invited">
          <span class="invited__who">
            <span class="invited__name">{{ name }}</span>
            <span class="muted invited__state">
              {{ pending ? 'Por enviar' : 'Esperando su respuesta' }}
            </span>
          </span>
          <AppButton
            v-if="confirming !== userId"
            variant="secondary"
            :aria-label="`Cancelar la invitación de ${name}`"
            @click="confirming = userId"
          >
            Cancelar
          </AppButton>
        </div>
        <div v-if="confirming === userId" class="confirm">
          <p>¿Cancelar la invitación de {{ name }}?</p>
          <div class="confirm__actions">
            <AppButton @click="cancel(userId)">Sí, cancelarla</AppButton>
            <AppButton variant="secondary" @click="confirming = null">No</AppButton>
          </div>
        </div>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.invitations {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding-top: var(--space-3);
  border-top: 1px solid var(--color-border);
}

.invitations__title {
  margin: 0;
  font-size: var(--font-size-md, 1rem);
}

.invited {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}

.invited__who {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
  overflow-wrap: anywhere;
}

.invited__state {
  font-size: var(--font-size-sm);
}

.confirm {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  overflow-wrap: anywhere;
}

.confirm__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
