import { describe, expect, it } from 'vitest'
import { errorMessage, firstFieldErrors } from '../errors'
import { ApiError, NetworkError } from '../http'

describe('errorMessage', () => {
  it.each([
    [new NetworkError('offline'), /No hay conexión/],
    [new NetworkError('timeout'), /muy lenta/],
    [new NetworkError('failed'), /No se pudo conectar/],
    [new ApiError(429, null), /Demasiados intentos/],
    [new ApiError(503, null), /problema temporal/],
    [new ApiError(403, { message: 'Acceso denegado.' }), /^Acceso denegado\.$/],
    [new ApiError(404, null), /No se pudo completar/],
    [new Error('boom'), /error inesperado/],
  ])('explains %o in Spanish', (error, expected) => {
    expect(errorMessage(error)).toMatch(expected)
  })
})

describe('firstFieldErrors', () => {
  it('keeps the first message per field and renames API fields', () => {
    const error = new ApiError(400, {
      success: false,
      error: { email: ['Primero', 'Segundo'], c_password: ['No coincide'], name: [] },
    })

    expect(firstFieldErrors(error, { c_password: 'passwordConfirmation' })).toEqual({
      email: 'Primero',
      passwordConfirmation: 'No coincide',
    })
  })
})
