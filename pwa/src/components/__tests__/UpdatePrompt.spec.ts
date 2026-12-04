import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import {
  needRefresh,
  offlineReady,
  registration,
  updateServiceWorker,
} from '@/__tests__/stubs/pwa-register'
import UpdatePrompt from '../UpdatePrompt.vue'

describe('UpdatePrompt', () => {
  it('stays out of the way until there is something to say', () => {
    expect(mount(UpdatePrompt).find('.toast').exists()).toBe(false)
  })

  it('offers to load a new version', async () => {
    needRefresh.value = true
    const wrapper = mount(UpdatePrompt)

    expect(wrapper.text()).toContain('Hay una versión nueva de Montana.')

    const [update, later] = wrapper.findAll('button')
    await update!.trigger('click')
    expect(updateServiceWorker).toHaveBeenCalledWith(true)

    expect(later!.text()).toBe('Después')
    await later!.trigger('click')
    expect(wrapper.find('.toast').exists()).toBe(false)
  })

  it('tells the user when the app works offline', async () => {
    offlineReady.value = true
    const wrapper = mount(UpdatePrompt)

    expect(wrapper.text()).toContain('lista para usarse sin conexión')
    expect(wrapper.findAll('button')).toHaveLength(1)

    await wrapper.get('button').trigger('click')
    expect(offlineReady.value).toBe(false)
  })

  it('checks for a new version every hour until it is removed', () => {
    vi.useFakeTimers()
    const wrapper = mount(UpdatePrompt)

    vi.advanceTimersByTime(60 * 60 * 1000)
    expect(registration.update).toHaveBeenCalledTimes(1)

    wrapper.unmount()
    vi.advanceTimersByTime(60 * 60 * 1000)
    expect(registration.update).toHaveBeenCalledTimes(1)
  })
})
