/**
 * `Retry-After` as milliseconds. Delta-seconds and HTTP-dates are both accepted. Unknown values are 0.
 */
export function retryAfterMs(headers: ReadonlyMap<string, string>, nowMs: number): number {
  const raw = headers.get("retry-after")
  if (raw === undefined) return 0
  if (/^\d+$/.test(raw)) return Number(raw) * 1000
  const when = Date.parse(raw)
  if (Number.isNaN(when)) return 0
  return Math.max(0, when - nowMs)
}
