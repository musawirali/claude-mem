import { Effect } from "effect"
import { DEFAULT_LOOKBACK_DAYS, MS_PER_DAY, SYNC_OVERLAP_MS } from "../constants.ts"
import { BadArgumentsError } from "../errors/bad-arguments-error.ts"
import { formatHarvestedAt } from "../note/format-harvested-at.ts"

const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/

/**
 * Normalizes an ISO-8601 date or timestamp to UTC `YYYY-MM-DDTHH:MM:SSZ`.
 * A date with no time is UTC midnight. Returns null when the text is not a real date.
 */
export function normalizeSince(value: string): string | null {
  if (!ISO.test(value)) return null
  const stamp = value.length === 10 ? `${value}T00:00:00Z` : value
  const parsed = Date.parse(stamp)
  if (Number.isNaN(parsed)) return null
  return formatHarvestedAt(parsed)
}

/** Inputs for the since window. `--since` wins over `--days`, which wins over the sync file. */
export interface SinceInput {
  readonly sinceFlag: string | undefined
  readonly daysFlag: number | undefined
  readonly lastSyncedAt: string | undefined
  readonly nowMs: number
}

/**
 * Resolves the sync window. `--days 0` starts at `nowMs`.
 * A missing or unreadable sync file means {@link DEFAULT_LOOKBACK_DAYS}.
 */
export function resolveSince(input: SinceInput): Effect.Effect<string, BadArgumentsError> {
  if (input.sinceFlag !== undefined) return fromSince(input.sinceFlag)
  if (input.daysFlag !== undefined) return Effect.succeed(formatHarvestedAt(input.nowMs - input.daysFlag * MS_PER_DAY))
  return Effect.succeed(fromCursor(input.lastSyncedAt, input.nowMs))
}

/**
 * A normalized `--since`, or exit 2 when the text is not a date.
 */
function fromSince(value: string): Effect.Effect<string, BadArgumentsError> {
  const normalized = normalizeSince(value)
  if (normalized === null) return Effect.fail(new BadArgumentsError({ message: "--since must be an ISO-8601 date" }))
  return Effect.succeed(normalized)
}

/**
 * The stored cursor minus the overlap, or the default lookback when the cursor cannot be read.
 */
function fromCursor(lastSyncedAt: string | undefined, nowMs: number): string {
  const normalized = lastSyncedAt === undefined ? null : normalizeSince(lastSyncedAt)
  if (normalized === null) return formatHarvestedAt(nowMs - DEFAULT_LOOKBACK_DAYS * MS_PER_DAY)
  return formatHarvestedAt(Date.parse(normalized) - SYNC_OVERLAP_MS)
}
