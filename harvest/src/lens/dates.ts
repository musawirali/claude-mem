import { DateTime, Duration, Effect, Option } from "effect"
import { MS_PER_DAY } from "./constants.ts"

/** A `YYYY-MM-DD` date with no time component. */
const DATE_ONLY = /^(\d{4}-\d{2}-\d{2})$/u

/**
 * Parses a date-only string as UTC midnight and returns it when it is a real calendar day.
 * `2026-02-31` is rejected because formatting it does not round-trip.
 */
export const utcMidnight = (date: string): DateTime.DateTime | undefined => {
  const match = DATE_ONLY.exec(date)
  const day = match?.[1]
  if (day === undefined) {
    return undefined
  }
  const parsed = DateTime.make(`${day}T00:00:00.000Z`)
  if (Option.isNone(parsed)) {
    return undefined
  }
  return DateTime.formatIsoDateUtc(parsed.value) === day ? parsed.value : undefined
}

/**
 * Normalizes a harvested timestamp to `YYYY-MM-DD` in UTC.
 * A date-only string is kept as that calendar day. An instant is converted to its UTC date.
 */
export const normalizeUtcDate = (input: string): string | undefined => {
  const midnight = utcMidnight(input)
  if (midnight !== undefined) {
    return DateTime.formatIsoDateUtc(midnight)
  }
  const parsed = DateTime.make(input)
  if (Option.isNone(parsed)) {
    return undefined
  }
  return DateTime.formatIsoDateUtc(parsed.value)
}

/**
 * Whole UTC days from `earlier` to `later`. A later `earlier` is negative.
 * An unparseable date yields 0 so a bad value cannot inflate a score.
 */
export const ageDays = (earlier: string, later: string): number => {
  const start = utcMidnight(earlier)
  const end = utcMidnight(later)
  if (start === undefined || end === undefined) {
    return 0
  }
  const millis = Duration.toMillis(DateTime.distance(start, end))
  return Math.round(millis / MS_PER_DAY)
}

/**
 * Today's UTC date from the Clock service. This is the only source of "now".
 */
export const todayUtc = Effect.map(DateTime.now, DateTime.formatIsoDateUtc)
