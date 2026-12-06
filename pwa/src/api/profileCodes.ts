/**
 * The codes the API stores in a profile, with what each one means. They
 * match the API's App\Enums and the README: a saved profile only makes sense
 * if both sides agree, so never renumber them.
 */

/** One choice of a code list. */
export interface CodeOption {
  value: number
  label: string
}

export const BLOOD_TYPES: readonly CodeOption[] = [
  { value: 1, label: 'A+' },
  { value: 2, label: 'A−' },
  { value: 3, label: 'B+' },
  { value: 4, label: 'B−' },
  { value: 5, label: 'AB+' },
  { value: 6, label: 'AB−' },
  { value: 7, label: 'O+' },
  { value: 8, label: 'O−' },
]

export const GENDERS: readonly CodeOption[] = [
  { value: 1, label: 'Masculino' },
  { value: 2, label: 'Femenino' },
]

/** Montana is only offered in Mexico for now: its calling code. */
export const MEXICO = 52

/** Mexico's states by their INEGI code. */
export const MEXICAN_STATES: readonly CodeOption[] = [
  { value: 1, label: 'Aguascalientes' },
  { value: 2, label: 'Baja California' },
  { value: 3, label: 'Baja California Sur' },
  { value: 4, label: 'Campeche' },
  { value: 5, label: 'Coahuila' },
  { value: 6, label: 'Colima' },
  { value: 7, label: 'Chiapas' },
  { value: 8, label: 'Chihuahua' },
  { value: 9, label: 'Ciudad de México' },
  { value: 10, label: 'Durango' },
  { value: 11, label: 'Guanajuato' },
  { value: 12, label: 'Guerrero' },
  { value: 13, label: 'Hidalgo' },
  { value: 14, label: 'Jalisco' },
  { value: 15, label: 'Estado de México' },
  { value: 16, label: 'Michoacán' },
  { value: 17, label: 'Morelos' },
  { value: 18, label: 'Nayarit' },
  { value: 19, label: 'Nuevo León' },
  { value: 20, label: 'Oaxaca' },
  { value: 21, label: 'Puebla' },
  { value: 22, label: 'Querétaro' },
  { value: 23, label: 'Quintana Roo' },
  { value: 24, label: 'San Luis Potosí' },
  { value: 25, label: 'Sinaloa' },
  { value: 26, label: 'Sonora' },
  { value: 27, label: 'Tabasco' },
  { value: 28, label: 'Tamaulipas' },
  { value: 29, label: 'Tlaxcala' },
  { value: 30, label: 'Veracruz' },
  { value: 31, label: 'Yucatán' },
  { value: 32, label: 'Zacatecas' },
]

const collator = new Intl.Collator('es-MX', { sensitivity: 'base' })

/** The states in alphabetical order, as people look for theirs. */
export const STATES_BY_NAME: readonly CodeOption[] = [...MEXICAN_STATES].sort((a, b) =>
  collator.compare(a.label, b.label),
)

/**
 * The code a saved profile holds, if it is on the list. Copies saved by
 * older versions may hold it as text ("7"); anything unknown is null, so the
 * user picks again.
 */
export function knownCode(options: readonly CodeOption[], code: unknown): number | null {
  const value = typeof code === 'string' && code.trim() !== '' ? Number(code) : code

  return options.some((option) => option.value === value) ? (value as number) : null
}
