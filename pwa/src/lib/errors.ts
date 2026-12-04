import { ApiError, NetworkError } from './http'

/** A short Spanish explanation of why a request failed, for the person using the app. */
export function errorMessage(error: unknown): string {
  if (error instanceof NetworkError) {
    switch (error.reason) {
      case 'offline':
        return 'No hay conexión a internet. Inténtalo de nuevo cuando tengas señal.'
      case 'timeout':
        return 'La conexión es muy lenta y la solicitud tardó demasiado. Inténtalo de nuevo.'
      default:
        return 'No se pudo conectar con Montana. Revisa tu señal e inténtalo de nuevo.'
    }
  }

  if (error instanceof ApiError) {
    if (error.status === 429) {
      return 'Demasiados intentos. Espera un momento e inténtalo de nuevo.'
    }

    if (error.isRetryable) {
      return 'Montana tiene un problema temporal. Inténtalo de nuevo en unos minutos.'
    }

    return error.serverMessage ?? 'No se pudo completar la solicitud.'
  }

  return 'Ocurrió un error inesperado.'
}

/**
 * First validation message per field, with API field names translated to
 * the form's own (e.g. `c_password` -> `passwordConfirmation`).
 */
export function firstFieldErrors(
  error: ApiError,
  rename: Record<string, string> = {},
): Record<string, string> {
  const fields: Record<string, string> = {}

  for (const [field, messages] of Object.entries(error.fieldErrors)) {
    const first = messages[0]

    if (first) {
      fields[rename[field] ?? field] = first
    }
  }

  return fields
}
