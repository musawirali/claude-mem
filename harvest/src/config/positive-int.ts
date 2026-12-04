/**
 * Reads a positive integer from the environment. Anything else returns the fallback.
 */
export function positiveInt(env: Readonly<Record<string, string | undefined>>, key: string, fallback: number): number {
  const raw = env[key]
  if (raw === undefined || !/^\d+$/.test(raw)) return fallback
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value <= 0) return fallback
  return value
}
