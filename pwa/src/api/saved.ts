import type { OutboxEntry } from '@/lib/db'
import { updateSavedFixtures } from './fixtures'
import { updateSavedInvitations } from './invitations'
import { updateSavedLeagues } from './leagues'
import { updateSavedStats } from './playerStats'
import { rememberSavedProfile } from './profile'
import { updateSavedTeams } from './teams'
import { updateSavedTournaments } from './tournaments'
import { updateSavedTournamentTeams } from './tournamentTeams'

/**
 * Make the data saved on the device match a change the API accepted (the
 * outbox's onSent), so it shows at once, even without signal.
 */
export async function updateSavedData(entry: OutboxEntry, response: unknown): Promise<void> {
  await rememberSavedProfile(entry, response)
  await updateSavedTeams(entry, response)
  await updateSavedInvitations(entry, response)
  await updateSavedLeagues(entry, response)
  await updateSavedTournaments(entry, response)
  await updateSavedTournamentTeams(entry, response)
  await updateSavedFixtures(entry, response)
  await updateSavedStats(entry, response)
}
