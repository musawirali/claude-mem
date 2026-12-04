import type { PostedComment } from "../model/batch-input.ts"

/** A `## Review YYYY-MM-DD` heading. Words after the date are allowed. */
const REVIEW_HEADING = /^## Review (\d{4}-\d{2}-\d{2})(?:[ \t].*)?$/u

/** A posted comment. The path stops at the first closing backtick, so a later backtick stays in the text. */
const POST_LINE = /^- \[post\] `([^`]+):(\d+)` \((brief|edited|mine)\): (.*)$/u

/** A line that tried to be a post comment. A match that fails {@link POST_LINE} is malformed. */
const POST_START = /^- \[post\]/u

/** The marker that this review was actually posted. The URL itself is not stored. */
const POSTED_MARK = /^- \[posted\] \S/u

/** A line number of at least 1, without a leading zero. */
const POST_LINE_NUMBER = /^[1-9]\d*$/u

/** A review section while its lines are being collected. */
interface OpenReview {
  readonly date: string
  readonly comments: PostedComment[]
  readonly skipped: string[]
  marked: boolean
}

/** Posted comments, and the malformed post lines from sections that were posted. */
export interface PostedParse {
  readonly comments: readonly PostedComment[]
  readonly skipped: readonly string[]
}

/**
 * Parses `## Review` sections. A section with no `[posted]` line is ignored, including
 * its malformed lines. A malformed `[post]` line in a posted section is skipped.
 * Brief sections and every other line are ignored.
 */
export const parsePosted = (markdown: string): PostedParse => {
  const comments: PostedComment[] = []
  const skipped: string[] = []
  let current: OpenReview | undefined
  for (const raw of markdown.split("\n")) {
    current = readLine(comments, skipped, current, stripCr(raw))
  }
  finish(comments, skipped, current)
  return { comments, skipped }
}

/** Removes one trailing CR so a CRLF file matches the same patterns. */
const stripCr = (line: string): string =>
  line.endsWith("\r") ? line.slice(0, -1) : line

/**
 * Applies one line. A review heading opens a section. Any other H2 closes it.
 * Nested headings do not.
 */
const readLine = (
  comments: PostedComment[],
  skipped: string[],
  current: OpenReview | undefined,
  line: string,
): OpenReview | undefined => {
  const date = REVIEW_HEADING.exec(line)?.[1]
  if (date !== undefined) {
    finish(comments, skipped, current)
    return openReview(date)
  }
  if (line.startsWith("## ")) {
    finish(comments, skipped, current)
    return undefined
  }
  return takeLine(current, line)
}

/** An empty review section for `date`. */
const openReview = (date: string): OpenReview => ({
  date,
  comments: [],
  skipped: [],
  marked: false,
})

/**
 * Records a posted marker or a post line. A `[post]` line that does not match is
 * remembered so a posted section can report it.
 */
const takeLine = (current: OpenReview | undefined, line: string): OpenReview | undefined => {
  if (current === undefined) {
    return undefined
  }
  if (POSTED_MARK.test(line)) {
    current.marked = true
    return current
  }
  const comment = readPost(current.date, line)
  if (comment !== undefined) {
    current.comments.push(comment)
    return current
  }
  if (POST_START.test(line)) {
    current.skipped.push(line)
  }
  return current
}

/** Keeps a posted section. An unposted section is dropped, malformed lines included. */
const finish = (
  comments: PostedComment[],
  skipped: string[],
  current: OpenReview | undefined,
): void => {
  if (current === undefined || !current.marked) {
    return
  }
  comments.push(...current.comments)
  skipped.push(...current.skipped)
}

/** One post line, or undefined when the line is not a well-formed post. Blank text is malformed. */
const readPost = (date: string, line: string): PostedComment | undefined => {
  const match = POST_LINE.exec(line)
  const path = match?.[1]
  const digits = match?.[2]
  const origin = match?.[3]
  const text = match?.[4]?.trim()
  if (path === undefined || digits === undefined || origin === undefined || text === undefined || text.length === 0) {
    return undefined
  }
  const lineNumber = postLine(digits)
  if (lineNumber === undefined || !isOrigin(origin)) {
    return undefined
  }
  return { date, origin, path, line: lineNumber, text }
}

/** A line number of at least 1 that fits in a safe integer. Leading zeros are rejected. */
const postLine = (digits: string): number | undefined => {
  if (!POST_LINE_NUMBER.test(digits)) {
    return undefined
  }
  const number = Number(digits)
  return Number.isSafeInteger(number) ? number : undefined
}

/** Narrows a regex capture to a post origin. */
const isOrigin = (value: string): value is PostedComment["origin"] =>
  value === "brief" || value === "edited" || value === "mine"
