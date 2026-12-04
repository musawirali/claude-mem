const DAY = /^(\d{4}-\d{2}-\d{2})/

/**
 * UTC calendar day for a GitHub timestamp. Returns null when the value is not a date.
 */
export function utcDay(iso: string): string | null {
  const match = DAY.exec(iso)
  const day = match?.[1]
  if (day !== undefined) return day
  const parsed = Date.parse(iso)
  if (Number.isNaN(parsed)) return null
  return new Date(parsed).toISOString().slice(0, 10)
}
