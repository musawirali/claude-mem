import { Effect } from "effect"
import { BadArgumentsError } from "../errors/bad-arguments-error.ts"
import { EVENT_APPROVE, SUMMARY_REQUIRED } from "./constants.ts"
import type { ParsedReview, ReviewEvent } from "./review-schema.ts"

/**
 * COMMENT and REQUEST_CHANGES need a `[summary]` line. APPROVE may be empty.
 * The check runs before any GitHub call.
 */
export function requireText(event: ReviewEvent, review: ParsedReview): Effect.Effect<void, BadArgumentsError> {
  if (event === EVENT_APPROVE) return Effect.void
  if (review.summary !== null && review.summary.trim().length > 0) return Effect.void
  return Effect.fail(new BadArgumentsError({ message: SUMMARY_REQUIRED }))
}
