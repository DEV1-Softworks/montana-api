/** An object, to read fields from data the app didn't make (an API answer, a saved copy). */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
