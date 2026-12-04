import { EVENT_APPROVE, EVENT_COMMENT, EVENT_REQUEST_CHANGES, ORIGIN_BRIEF, ORIGIN_EDITED, ORIGIN_MINE } from "./constants.ts"
import type { ReviewEvent, ReviewOrigin } from "./review-schema.ts"

/**
 * True when `value` is one of the three review events.
 */
export function isReviewEvent(value: string): value is ReviewEvent {
  return value === EVENT_COMMENT || value === EVENT_APPROVE || value === EVENT_REQUEST_CHANGES
}

/**
 * True when `value` is `brief`, `edited` or `mine`.
 */
export function isReviewOrigin(value: string): value is ReviewOrigin {
  return value === ORIGIN_BRIEF || value === ORIGIN_EDITED || value === ORIGIN_MINE
}
