import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import AppAlert from '../AppAlert.vue'
import AppButton from '../AppButton.vue'
import AppSelectField from '../AppSelectField.vue'
import AppTextField from '../AppTextField.vue'

describe('AppButton', () => {
  it('renders a primary button by default', () => {
    const wrapper = mount(AppButton, { slots: { default: 'Guardar' } })
    const button = wrapper.get('button')

    expect(button.text()).toBe('Guardar')
    expect(button.attributes('type')).toBe('button')
    expect(button.classes()).toContain('button--primary')
    expect(button.classes()).not.toContain('button--block')
    expect(button.attributes('aria-busy')).toBeUndefined()
  })

  it('shows progress and blocks repeat taps while loading', () => {
    const wrapper = mount(AppButton, {
      props: { type: 'submit', variant: 'secondary', block: true, loading: true },
    })
    const button = wrapper.get('button')

    expect(button.attributes('type')).toBe('submit')
    expect(button.classes()).toEqual(expect.arrayContaining(['button--secondary', 'button--block']))
    expect(button.attributes('disabled')).toBeDefined()
    expect(button.attributes('aria-busy')).toBe('true')
    expect(wrapper.find('.button__spinner').exists()).toBe(true)
  })

  it('renders a link that looks like a button when given a route', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { render: () => null } },
        { path: '/registro', name: 'register', component: { render: () => null } },
      ],
    })
    await router.push('/')
    const wrapper = mount(AppButton, {
      props: { to: { name: 'register' }, variant: 'secondary', block: true },
      slots: { default: 'Crear cuenta' },
      global: { plugins: [router] },
    })

    const link = wrapper.get('a')
    expect(link.text()).toBe('Crear cuenta')
    expect(link.attributes('href')).toBe('/registro')
    expect(link.classes()).toEqual(
      expect.arrayContaining(['button', 'button--secondary', 'button--block']),
    )
    expect(wrapper.find('button').exists()).toBe(false)
  })
})

describe('AppTextField', () => {
  function mountField(props: { hint?: string; error?: string } = {}) {
    return mount(AppTextField, { props: { label: 'Correo', modelValue: '', ...props } })
  }

  it('labels the input and updates the model', async () => {
    const wrapper = mountField()
    const input = wrapper.get('input')

    expect(wrapper.get('label').attributes('for')).toBe(input.attributes('id'))

    await input.setValue('ana@example.com')

    expect(wrapper.emitted('update:modelValue')).toEqual([['ana@example.com']])
  })

  it('points screen readers to the hint', () => {
    const wrapper = mountField({ hint: 'Sin correos temporales.' })
    const hint = wrapper.get('.field__hint')

    expect(wrapper.get('input').attributes('aria-describedby')).toBe(hint.attributes('id'))
    expect(wrapper.get('input').attributes('aria-invalid')).toBeUndefined()
  })

  it('shows the error instead of the hint and marks the input invalid', () => {
    const wrapper = mountField({ hint: 'Sin correos temporales.', error: 'Correo no válido.' })
    const error = wrapper.get('.field__error')

    expect(error.text()).toBe('Correo no válido.')
    expect(wrapper.find('.field__hint').exists()).toBe(false)
    expect(wrapper.get('input').attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('input').attributes('aria-describedby')).toBe(error.attributes('id'))
  })

  it('describes nothing when there is no hint or error', () => {
    expect(mountField().get('input').attributes('aria-describedby')).toBeUndefined()
  })
})

describe('AppSelectField', () => {
  const options = [
    { value: 1, label: 'Masculino' },
    { value: 2, label: 'Femenino' },
  ]

  function mountSelect(props: { modelValue?: number | null; hint?: string; error?: string } = {}) {
    return mount(AppSelectField, {
      props: { label: 'Género', options, modelValue: null, ...props },
    })
  }

  it('labels the list and asks for a choice until one is made', () => {
    const wrapper = mountSelect()
    const select = wrapper.get('select')
    const [placeholder] = wrapper.findAll('option')

    expect(wrapper.get('label').attributes('for')).toBe(select.attributes('id'))
    expect(wrapper.findAll('option').map((option) => option.text())).toEqual([
      'Elige una opción',
      'Masculino',
      'Femenino',
    ])
    expect(placeholder!.element.selected).toBe(true)
    expect(placeholder!.attributes('disabled')).toBeDefined()
  })

  it('shows the choice made and gives back its code as a number', async () => {
    const wrapper = mountSelect({ modelValue: 2 })

    expect(wrapper.get('select').element.value).toBe('2')

    await wrapper.get('select').setValue('1')

    expect(wrapper.emitted('update:modelValue')).toEqual([[1]])
  })

  it('points screen readers to the hint, or to the error instead', async () => {
    const wrapper = mountSelect({ hint: 'Como aparece en tu INE.' })
    const hint = wrapper.get('.field__hint')

    expect(wrapper.get('select').attributes('aria-describedby')).toBe(hint.attributes('id'))
    expect(wrapper.get('select').attributes('aria-invalid')).toBeUndefined()

    await wrapper.setProps({ error: 'Elige tu género.' })
    const error = wrapper.get('.field__error')

    expect(error.text()).toBe('Elige tu género.')
    expect(wrapper.find('.field__hint').exists()).toBe(false)
    expect(wrapper.get('select').attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('select').attributes('aria-describedby')).toBe(error.attributes('id'))
  })

  it('describes nothing when there is no hint or error', () => {
    expect(mountSelect().get('select').attributes('aria-describedby')).toBeUndefined()
  })
})

describe('AppAlert', () => {
  it('interrupts screen readers only for errors', () => {
    expect(mount(AppAlert, { props: { tone: 'error' } }).attributes('role')).toBe('alert')
    expect(mount(AppAlert).attributes('role')).toBe('status')
    expect(mount(AppAlert).classes()).toContain('alert--info')
  })
})
