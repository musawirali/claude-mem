import { Effect, Schema } from "effect"
import { BadArgumentsError } from "../errors/bad-arguments-error.ts"
import {
  NO_REVIEW_SECTION,
  ORIGIN_BRIEF,
  ORIGIN_EDITED,
  ORIGIN_MINE,
  POST_LINE_INVALID,
  REVIEW_ALREADY_POSTED,
  SUMMARY_INVALID,
  SUMMARY_REPEATED,
} from "./constants.ts"
import { isReviewOrigin } from "./event.ts"
import { ParsedReview, type ReviewComment } from "./review-schema.ts"

/** A `## Review YYYY-MM-DD` heading. Words after the date are allowed. */
const REVIEW_HEADING = /^## Review (\d{4}-\d{2}-\d{2})(?:[ \t].*)?$/u

/** Any other H2 closes the review section. `###` does not. */
const H2 = /^## /u

/** `- [summary] <text>`. The text is required. */
const SUMMARY_LINE = /^- \[summary\] (.+)$/u

/** Prefix used to notice a summary line that does not match {@link SUMMARY_LINE}. */
const SUMMARY_PREFIX = "- [summary]"

/** A well-formed `[post]` line. The path and line sit inside one pair of backticks. */
const POST_LINE = new RegExp(
  "^- \\[post\\] `([^`]+):(\\d+)` \\((" + ORIGIN_BRIEF + "|" + ORIGIN_EDITED + "|" + ORIGIN_MINE + ")\\): (.*)$",
  "u",
)

/** A line that tried to be a post comment. */
const POST_START = /^- \[post\]/u

/** Any posted marker. A second run must not post again. */
const POSTED_LINE = /^- \[posted\]/u

/** A line number of at least 1, without a leading zero. */
const LINE_NUMBER = /^[1-9]\d*$/u

/** Lines collected under the latest review heading. */
interface OpenSection {
  readonly date: string
  readonly lines: string[]
}

/** What one non-body line does to the section walk. */
type SectionStep =
  | { readonly kind: "open"; readonly section: OpenSection }
  | { readonly kind: "close" }
  | { readonly kind: "line" }

/**
 * Parses the last `## Review` section. Refuses when it is missing, already posted,
 * or contains a `[post]` or `[summary]` line that does not match the contract.
 */
export function parseReview(markdown: string): Effect.Effect<ParsedReview, BadArgumentsError> {
  const section = lastReview(markdown)
  if (section === null) return Effect.fail(new BadArgumentsError({ message: NO_REVIEW_SECTION }))
  return decodeReview(section)
}

/**
 * The last review heading and the lines under it, up to the next H2.
 */
function lastReview(markdown: string): OpenSection | null {
  let found: OpenSection | null = null
  let open: OpenSection | null = null
  for (const raw of markdown.split("\n")) {
    const line = stripCr(raw)
    const step = nextSection(line)
    if (step.kind === "open") {
      open = step.section
      found = step.section
      continue
    }
    if (step.kind === "close") {
      open = null
      continue
    }
    if (open !== null) open.lines.push(line)
  }
  return found
}

/**
 * A review heading opens a section. Any other H2 closes it.
 */
function nextSection(line: string): SectionStep {
  const date = REVIEW_HEADING.exec(line)?.[1]
  if (date !== undefined) return { kind: "open", section: { date, lines: [] } }
  if (H2.test(line)) return { kind: "close" }
  return { kind: "line" }
}

/**
 * Removes one trailing CR so a CRLF file matches the same patterns.
 */
function stripCr(line: string): string {
  return line.endsWith("\r") ? line.slice(0, -1) : line
}

/**
 * Checks the section, then decodes it with the review schema.
 */
function decodeReview(section: OpenSection): Effect.Effect<ParsedReview, BadArgumentsError> {
  const draft = collect(section)
  if (draft instanceof BadArgumentsError) return Effect.fail(draft)
  return Schema.decodeUnknownEffect(ParsedReview)(draft).pipe(
    Effect.mapError(() => new BadArgumentsError({ message: POST_LINE_INVALID })),
  )
}

/**
 * One summary, the post lines, or a refusal.
 */
function collect(section: OpenSection): ParsedReview | BadArgumentsError {
  let summary: string | null = null
  const comments: ReviewComment[] = []
  for (const line of section.lines) {
    const next = readReviewLine(line, summary, comments)
    if (next instanceof BadArgumentsError) return next
    summary = next
  }
  return { date: section.date, summary, comments }
}

/**
 * Applies one line. Blank lines and anything that is not a review marker are ignored.
 */
function readReviewLine(
  line: string,
  summary: string | null,
  comments: ReviewComment[],
): string | null | BadArgumentsError {
  if (line.length === 0) return summary
  if (POSTED_LINE.test(line)) return new BadArgumentsError({ message: REVIEW_ALREADY_POSTED })
  if (line.startsWith(SUMMARY_PREFIX)) return readSummary(line, summary)
  if (POST_START.test(line)) return pushPost(line, summary, comments)
  return summary
}

/**
 * Keeps the first summary. A second one, or an empty one, is a refusal.
 */
function readSummary(line: string, summary: string | null): string | BadArgumentsError {
  if (summary !== null) return new BadArgumentsError({ message: SUMMARY_REPEATED })
  const text = SUMMARY_LINE.exec(line)?.[1]?.trim()
  if (text === undefined || text.length === 0) return new BadArgumentsError({ message: SUMMARY_INVALID })
  return text
}

/**
 * Appends one post line. A line that starts with `[post]` but does not parse is a refusal.
 */
function pushPost(
  line: string,
  summary: string | null,
  comments: ReviewComment[],
): string | null | BadArgumentsError {
  const comment = commentFrom(line)
  if (comment === null) return new BadArgumentsError({ message: POST_LINE_INVALID })
  comments.push(comment)
  return summary
}

/**
 * One post line, or null when the line does not match.
 */
function commentFrom(line: string): ReviewComment | null {
  const match = POST_LINE.exec(line)
  const path = match?.[1]
  const digits = match?.[2]
  const origin = match?.[3]
  const text = match?.[4]
  if (path === undefined || digits === undefined || origin === undefined || text === undefined) return null
  if (text.trim().length === 0 || !LINE_NUMBER.test(digits) || !isReviewOrigin(origin)) return null
  const lineNumber = Number(digits)
  if (!Number.isSafeInteger(lineNumber)) return null
  return { path, line: lineNumber, origin, text }
}
