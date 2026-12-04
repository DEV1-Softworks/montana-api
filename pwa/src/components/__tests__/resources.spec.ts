import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { h, ref, shallowRef } from 'vue'
import type { CachedResource } from '@/lib/cache'
import { ApiError, NetworkError } from '@/lib/http'
import { formatDateTime } from '@/lib/format'
import DataFreshness from '../DataFreshness.vue'
import ResourceBlock from '../ResourceBlock.vue'

function resource<T>(
  state: { data?: T; storedAt?: number | null; refreshing?: boolean; error?: unknown } = {},
): CachedResource<T> {
  return {
    data: shallowRef(state.data),
    storedAt: ref(state.storedAt ?? null),
    refreshing: ref(state.refreshing ?? false),
    error: shallowRef(state.error ?? null),
    load: vi.fn(async () => {}),
    refresh: vi.fn(async () => {}),
  }
}

const offline = new NetworkError('failed')
const monday = new Date(2026, 10, 30, 9, 0).getTime()
const tuesday = new Date(2026, 11, 1, 18, 30).getTime()

describe('DataFreshness', () => {
  it('says when the oldest information on screen was updated', () => {
    const wrapper = mount(DataFreshness, {
      props: {
        resources: [
          resource({ storedAt: tuesday }),
          resource({ storedAt: monday }),
          resource({ storedAt: null }),
        ],
      },
    })

    expect(wrapper.text()).toContain(`Actualizado: ${formatDateTime(monday)}`)
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
  })

  it('says the information is saved when it could not be updated', () => {
    const wrapper = mount(DataFreshness, {
      props: { resources: [resource({ storedAt: tuesday }), resource({ error: offline })] },
    })

    expect(wrapper.get('[role="status"]').text()).toBe(
      `Mostrando la información guardada del ${formatDateTime(tuesday)}. No se pudo actualizar: No se pudo conectar con Montana. Revisa tu señal e inténtalo de nuevo.`,
    )
  })

  it('refreshes every resource and shows it is working', async () => {
    const resources = [resource({ refreshing: true }), resource()]
    const wrapper = mount(DataFreshness, { props: { resources } })

    const button = wrapper.get('button')
    expect(button.text()).toBe('Actualizando…')
    expect(button.attributes('aria-busy')).toBe('true')

    resources[0]!.refreshing.value = false
    await wrapper.vm.$nextTick()
    await button.trigger('click')

    expect(button.text()).toBe('Actualizar')
    for (const each of resources) {
      expect(each.refresh).toHaveBeenCalledTimes(1)
    }
  })
})

describe('ResourceBlock', () => {
  function block<T>(state: Parameters<typeof resource<T>>[0]) {
    return mount(ResourceBlock<T>, {
      props: { resource: resource(state), loadingText: 'Cargando…', emptyText: 'Nada aún.' },
      slots: {
        default: ({ data }: { data: T }) => h('p', { class: 'data' }, JSON.stringify(data)),
      },
    })
  }

  it('shows the data through its slot', () => {
    expect(
      block({ data: ['Team Rex'] })
        .get('.data')
        .text(),
    ).toBe('["Team Rex"]')
  })

  it('shows the data it has even when the refresh failed', () => {
    const wrapper = block({ data: { name: 'Team Rex' }, error: offline })

    expect(wrapper.get('.data').text()).toBe('{"name":"Team Rex"}')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('says an empty list is empty', () => {
    expect(block({ data: [] }).text()).toBe('Nada aún.')
  })

  it('says it is loading while nothing is known', () => {
    expect(block({ refreshing: true }).text()).toBe('Cargando…')
  })

  it('keeps saying it is loading while retrying after an error', () => {
    expect(block({ refreshing: true, error: offline }).text()).toBe('Cargando…')
  })

  it('explains the error when there is nothing to show', () => {
    const wrapper = block({ error: new ApiError(403, { message: 'No tienes permiso.' }) })

    expect(wrapper.get('[role="alert"]').text()).toBe('No tienes permiso.')
  })
})
