import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { jsonResponse, mockFetch } from '@/__tests__/helpers'
import { reportNetworkFailure } from '@/lib/connectivity'
import { getDb } from '@/lib/db'
import { configureOutbox, enqueue, flush, pendingCount, syncing } from '@/lib/outbox'
import ConnectionStatus from '../ConnectionStatus.vue'

const createTeam = { method: 'POST' as const, path: '/teams', body: {}, label: 'Crear equipo' }

describe('ConnectionStatus', () => {
  it('shows nothing while online with nothing to send', () => {
    expect(mount(ConnectionStatus).text()).toBe('')
  })

  it('reassures the user that the app still works without signal', async () => {
    const wrapper = mount(ConnectionStatus)

    reportNetworkFailure()
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('Sin conexión.')
    expect(wrapper.text()).toContain('Puedes seguir usando Montana con los datos guardados.')
  })

  it('says how many changes will go out when the signal returns', async () => {
    const wrapper = mount(ConnectionStatus)

    reportNetworkFailure()
    pendingCount.value = 1
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('Tienes 1 cambio por enviar; se enviarán solos')
  })

  it('shows changes being sent', async () => {
    const wrapper = mount(ConnectionStatus)

    pendingCount.value = 2
    syncing.value = true
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('Enviando 2 cambios…')
    expect(wrapper.find('button').exists()).toBe(false)
  })

  it('lets the user send waiting changes now', async () => {
    configureOutbox({ getToken: () => '1|abc', onUnauthorized: () => {} })
    mockFetch(() => jsonResponse(503))
    await enqueue(createTeam)
    await flush()
    const wrapper = mount(ConnectionStatus)
    expect(wrapper.text()).toContain('Tienes 1 cambio por enviar.')

    const fetchMock = mockFetch(() => jsonResponse(200, {}))
    await wrapper.get('button').trigger('click')

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(wrapper.text()).toBe(''))
  })

  it('lets the user retry or discard a change the API rejected', async () => {
    configureOutbox({ getToken: () => '1|abc', onUnauthorized: () => {} })
    mockFetch(() => jsonResponse(400, { success: false, error: { team_name: ['Ya existe.'] } }))
    await enqueue({ ...createTeam, label: 'Crear Rex' })
    await enqueue({ ...createTeam, label: 'Crear Lobos' })
    await flush()
    const wrapper = mount(ConnectionStatus)

    const alerts = wrapper.findAll('[role="alert"]')
    expect(alerts.map((alert) => alert.find('p').text())).toEqual([
      'No se pudo guardar «Crear Rex»: Ya existe.',
      'No se pudo guardar «Crear Lobos»: Ya existe.',
    ])

    const fetchMock = mockFetch(() => jsonResponse(200, {}))
    await alerts[0]!.findAll('button')[0]!.trigger('click')
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))

    await alerts[1]!.findAll('button')[1]!.trigger('click')
    await vi.waitFor(() => expect(wrapper.findAll('[role="alert"]')).toHaveLength(0))
    expect(await (await getDb()).getAll('outbox')).toEqual([])
  })
})
