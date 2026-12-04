import { BODY_CUT_SUFFIX, BODY_MAX_CHARS } from "../constants.ts"

/**
 * Cuts a body to `max` characters and marks the cut.
 * Suggestion fences are ordinary text, so they survive until the limit.
 */
export function cutTo(body: string, max: number): string {
  if (body.length <= max) return body
  return `${body.slice(0, max)}${BODY_CUT_SUFFIX}`
}

/**
 * Cuts a note body to the note limit.
 */
export function cutBody(body: string): string {
  return cutTo(body, BODY_MAX_CHARS)
}
