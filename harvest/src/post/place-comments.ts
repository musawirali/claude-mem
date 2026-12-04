import { SIDE_RIGHT } from "./constants.ts"
import type { InlineComment, ReviewComment } from "./review-schema.ts"

/** A review split into the GitHub body and the inline comments. */
export interface PlacedReview {
  readonly body: string
  readonly comments: readonly InlineComment[]
  readonly inline: number
  readonly inBody: number
}

/**
 * Puts each comment inline when its line is on the new side of that path's current diff.
 * Every other comment is appended to the body, after the summary, as `` `path:line`: text ``.
 */
export function placeComments(
  summary: string | null,
  comments: readonly ReviewComment[],
  lines: ReadonlyMap<string, ReadonlySet<number>>,
): PlacedReview {
  const inline: InlineComment[] = []
  const bodyLines: string[] = []
  for (const comment of comments) putComment(comment, lines, inline, bodyLines)
  return { body: reviewBody(summary, bodyLines), comments: inline, inline: inline.length, inBody: bodyLines.length }
}

/**
 * One comment, either inline on `RIGHT` or as a body line.
 */
function putComment(
  comment: ReviewComment,
  lines: ReadonlyMap<string, ReadonlySet<number>>,
  inline: InlineComment[],
  bodyLines: string[],
): void {
  if (lines.get(comment.path)?.has(comment.line) === true) {
    inline.push({ path: comment.path, line: comment.line, side: SIDE_RIGHT, body: comment.text })
    return
  }
  bodyLines.push(quoted(comment))
}

/**
 * The body form of a comment that cannot be inline.
 */
function quoted(comment: ReviewComment): string {
  return `\`${comment.path}:${comment.line}\`: ${comment.text}`
}

/**
 * Summary first, then one body comment per line. Either part may be absent.
 */
function reviewBody(summary: string | null, lines: readonly string[]): string {
  if (summary === null) return lines.join("\n")
  if (lines.length === 0) return summary
  return `${summary}\n${lines.join("\n")}`
}
