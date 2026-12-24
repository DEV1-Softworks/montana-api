<script setup lang="ts">
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import {
  acceptInvitation,
  declineInvitation,
  forgetMyInvitation,
  rememberAcceptedInvitation,
  type MyInvitation,
} from '@/api/invitations'
import { branchName } from '@/api/branches'
import { sportName } from '@/api/sports'
import { playerName } from '@/api/teams'
import type { CachedResource } from '@/lib/cache'
import { isOnline } from '@/lib/connectivity'
import { errorMessage } from '@/lib/errors'
import { ApiError } from '@/lib/http'
import { useAuthStore } from '@/stores/auth'
import AppAlert from './AppAlert.vue'
import AppButton from './AppButton.vue'

/**
 * The teams that invited the user to play, for them to accept or turn
 * down: nobody is put on a team without their say. Answering goes straight
 * to the API and needs a connection, since the captain may have taken the
 * invitation back. With nothing to answer, and nothing just answered, the
 * card isn't there.
 */
const props = defineProps<{ invitations: CachedResource<MyInvitation[]> }>()

const auth = useAuthStore()

const listed = computed(() =>
  (props.invitations.data.value ?? []).map((invitation) => {
    const captain = invitation.captain ? playerName({ user: invitation.captain }) : null

    return {
      teamId: invitation.team_id,
      teamName: invitation.team.team_name,
      // "Fútbol soccer · Rama femenil · Te invita Ana López a jugar."
      detail: [
        sportName(invitation.team.sport),
        branchName(invitation.team.branch),
        captain ? `Te invita ${captain} a jugar.` : 'Te invitan a jugar.',
      ]
        .filter(Boolean)
        .join(' · '),
    }
  }),
)

/** The answer on its way: which invitation, and whether it is a yes. */
const answering = ref<{ teamId: number; accepting: boolean } | null>(null)
const answered = ref('')
const failure = ref('')

async function answer(teamId: number, teamName: string, accepting: boolean): Promise<void> {
  if (answering.value) {
    return
  }

  answering.value = { teamId, accepting }
  answered.value = ''
  failure.value = ''

  try {
    if (accepting) {
      await rememberAcceptedInvitation(await acceptInvitation(auth.token ?? '', teamId))
      answered.value = `Ya juegas en ${teamName}.`
    } else {
      await declineInvitation(auth.token ?? '', teamId)
      await forgetMyInvitation(teamId)
      answered.value = `Rechazaste la invitación de ${teamName}.`
    }
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      await auth.expireSession()
    } else if (error instanceof ApiError && error.status === 404) {
      // Taken back, or its team is gone: there is nothing left to answer.
      await forgetMyInvitation(teamId)
      failure.value = `La invitación de ${teamName} ya no está disponible.`
    } else {
      failure.value = errorMessage(error)
    }
  } finally {
    answering.value = null
  }
}

const isAnswering = (teamId: number, accepting: boolean) =>
  answering.value?.teamId === teamId && answering.value.accepting === accepting
</script>

<template>
  <section
    v-if="listed.length > 0 || answered || failure"
    class="card"
    aria-labelledby="invitations-title"
  >
    <h2 id="invitations-title" class="card__title">Invitaciones</h2>
    <AppAlert v-if="answered" tone="success">{{ answered }}</AppAlert>
    <AppAlert v-if="failure" tone="error">{{ failure }}</AppAlert>
    <AppAlert v-if="!isOnline && listed.length > 0" tone="info">
      Necesitas conexión para responder.
    </AppAlert>

    <ul v-if="listed.length > 0" class="list">
      <li v-for="{ teamId, teamName, detail } in listed" :key="teamId" class="list__item">
        <div class="invitation">
          <RouterLink :to="{ name: 'team', params: { id: teamId } }" class="invitation__team">
            {{ teamName }}
          </RouterLink>
          <span class="muted">{{ detail }}</span>
          <div class="invitation__actions">
            <AppButton
              :loading="isAnswering(teamId, true)"
              :disabled="!isOnline || answering !== null"
              :aria-label="`Aceptar la invitación de ${teamName}`"
              @click="answer(teamId, teamName, true)"
            >
              Aceptar
            </AppButton>
            <AppButton
              variant="secondary"
              :loading="isAnswering(teamId, false)"
              :disabled="!isOnline || answering !== null"
              :aria-label="`Rechazar la invitación de ${teamName}`"
              @click="answer(teamId, teamName, false)"
            >
              Rechazar
            </AppButton>
          </div>
        </div>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.invitation {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
  overflow-wrap: anywhere;
}

.invitation__team {
  font-weight: 600;
}

.invitation__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
