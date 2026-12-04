import { MY_RULES_HEADING } from "../constants.ts"

/** A fence marker. The closing line must start with the same marker. */
type Fence = "```" | "~~~"

/** One physical line and the index just past its newline. */
interface LineSpan {
  readonly content: string
  readonly next: number
}

/**
 * Bytes of the `## My rules` section, from its heading up to but not including the next
 * H2 (`## `). Fenced code is not a heading. A longer heading such as `## My ruleset` is
 * not this section. Undefined when the heading is absent.
 */
export const extractMyRules = (markdown: string): string | undefined => {
  const start = findHeading(markdown)
  if (start === undefined) {
    return undefined
  }
  const next = findNextH2(markdown, start)
  return next === undefined ? markdown.slice(start) : markdown.slice(start, next)
}

/**
 * The empty section written when the engineer has not created one yet.
 * The trailing blank line separates it from the generated sections.
 */
export const emptyMyRules = (): string => `${MY_RULES_HEADING}\n\n`

/**
 * Makes sure the preserved section ends with a blank line before the next generated heading.
 * A CRLF blank line (`\r\n\r\n`) is already a blank line, so nothing is appended.
 */
export const joinMyRules = (section: string): string => {
  if (endsWithBlank(section)) {
    return section
  }
  if (section.endsWith("\r\n")) {
    return `${section}\r\n`
  }
  return section.endsWith("\n") ? `${section}\n` : `${section}\n\n`
}

/** True when the section already ends in a blank LF or CRLF line. */
const endsWithBlank = (section: string): boolean =>
  section.endsWith("\n\n") || section.endsWith("\r\n\r\n")

/** Index of the exact My rules heading, skipping fences and longer headings. */
const findHeading = (markdown: string): number | undefined =>
  scan(markdown, 0, false)

/**
 * Index of the next H2 after the heading that starts at `from`.
 * The heading line itself is skipped. `## ` inside a fence is not a boundary.
 */
const findNextH2 = (markdown: string, from: number): number | undefined =>
  scan(markdown, lineAt(markdown, from).next, true)

/** Walks lines from `from` and returns the index of the heading this scan wants. */
const scan = (markdown: string, from: number, wantH2: boolean): number | undefined => {
  let fence: Fence | undefined
  let index = from
  while (index < markdown.length) {
    const line = lineAt(markdown, index)
    fence = nextFence(fence, line.content)
    if (fence === undefined && headingHit(line.content, wantH2)) {
      return index
    }
    if (line.next <= index) {
      return undefined
    }
    index = line.next
  }
  return undefined
}

/** The line at `start`, with a trailing CR removed from the compared text only. */
const lineAt = (markdown: string, start: number): LineSpan => {
  const newline = markdown.indexOf("\n", start)
  const end = newline < 0 ? markdown.length : newline
  const raw = markdown.slice(start, end)
  const content = raw.endsWith("\r") ? raw.slice(0, -1) : raw
  return { content, next: newline < 0 ? markdown.length : newline + 1 }
}

/** Fence state after this line. A line inside a fence cannot also be a heading. */
const nextFence = (fence: Fence | undefined, content: string): Fence | undefined => {
  const marker = fenceMarker(content)
  if (fence === undefined) {
    return marker
  }
  return content.startsWith(fence) ? undefined : fence
}

/** The fence this line opens, or undefined when it is ordinary text. */
const fenceMarker = (content: string): Fence | undefined => {
  if (content.startsWith("```")) {
    return "```"
  }
  return content.startsWith("~~~") ? "~~~" : undefined
}

/** True when this line is the heading the scan is looking for, and it is not fenced. */
const headingHit = (content: string, wantH2: boolean): boolean =>
  wantH2 ? content.startsWith("## ") : content === MY_RULES_HEADING
