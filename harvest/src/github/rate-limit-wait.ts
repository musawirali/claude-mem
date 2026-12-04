import { RETRY_AFTER_CAP_MS } from "../constants.ts"

/**
 * How long to wait before the next call when this response used the last remaining slot.
 * A reset further away than the cap is `"over-cap"` so the run fails instead of sleeping for hours.
 */
export function rateLimitWaitMs(remaining: number | null, resetUnix: number | null, nowMs: number): number | "over-cap" {
  if (remaining === null || remaining > 0 || resetUnix === null) return 0
  const wait = resetUnix * 1000 - nowMs
  if (wait <= 0) return 0
  if (wait > RETRY_AFTER_CAP_MS) return "over-cap"
  return wait
}
