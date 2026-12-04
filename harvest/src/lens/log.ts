import { DateTime, Effect } from "effect"
import { LOG_COMPONENT, LOG_DATE_END, LOG_DATE_START, LOG_TIME_END, LOG_TIME_START } from "./constants.ts"

/**
 * Formats a clock instant as `YYYY-MM-DD HH:MM:SS` in UTC, the vault log shape.
 */
export const formatLogStamp = (instant: DateTime.DateTime): string => {
  const iso = DateTime.formatIso(instant)
  return `${iso.slice(LOG_DATE_START, LOG_DATE_END)} ${iso.slice(LOG_TIME_START, LOG_TIME_END)}`
}

/**
 * Writes one lens log line to stderr. The stamp comes from Clock, never from `new Date`.
 */
export const logEvent = (message: string): Effect.Effect<void> =>
  Effect.gen(function* () {
    const instant = yield* DateTime.now
    const line = `[${formatLogStamp(instant)}] ${LOG_COMPONENT}: ${message}\n`
    yield* Effect.sync(() => {
      process.stderr.write(line)
    })
  })

/**
 * Writes a failure line. The message starts with ERROR, as the contract requires.
 */
export const logError = (message: string): Effect.Effect<void> =>
  logEvent(`ERROR ${message}`)
