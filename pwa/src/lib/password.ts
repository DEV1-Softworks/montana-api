/** The API's `User::MIN_PASSWORD_LENGTH`. */
export const MIN_PASSWORD_LENGTH = 8

/** What to fix in a new password and its confirmation, by form field. */
export function newPasswordErrors(password: string, confirmation: string): Record<string, string> {
  const errors: Record<string, string> = {}

  if (password === '') {
    errors.password = 'Escribe una contraseña.'
  } else if ([...password].length < MIN_PASSWORD_LENGTH) {
    // Spread counts characters, as the API does: an emoji is one, not two.
    errors.password = `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`
  }

  if (confirmation !== password) {
    errors.passwordConfirmation = 'Las contraseñas no coinciden.'
  }

  return errors
}
