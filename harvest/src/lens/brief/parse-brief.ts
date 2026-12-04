import type { BriefSection } from "../model/batch-input.ts"

/** A `## Brief YYYY-MM-DD` heading. The captured date is checked for a real calendar day later. */
const BRIEF_HEADING = /^## Brief (\d{4}-\d{2}-\d{2})$/u

/** One brief point. The tag is one of the five contract tags. */
const BRIEF_POINT = /^- \[(wrong|unsure|right|skim|feedback)\] (.*)$/u

/** A brief point tag. */
type BriefTagName = BriefSection["points"][number]["tag"]

/** A section being filled. The points array is mutable only while parsing. */
interface OpenBrief {
  readonly date: string
  readonly points: { tag: BriefTagName; text: string }[]
}

/**
 * Parses a brief file. Only `## Brief YYYY-MM-DD` sections count, and inside them
 * only lines matching the point pattern. Every other line is ignored, including
 * nested `###` headings, which do not end the section.
 */
export const parseBrief = (markdown: string): readonly BriefSection[] => {
  const sections: OpenBrief[] = []
  let current: OpenBrief | undefined
  for (const raw of markdown.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw
    current = readBriefLine(sections, current, line)
  }
  return sections
}

/**
 * Applies one line to the open brief section. A new brief heading starts a section.
 * Any other H2 closes it. Point lines append. Everything else is ignored.
 */
const readBriefLine = (
  sections: OpenBrief[],
  current: OpenBrief | undefined,
  line: string,
): OpenBrief | undefined => {
  const heading = BRIEF_HEADING.exec(line)
  const date = heading?.[1]
  if (date !== undefined) {
    const opened: OpenBrief = { date, points: [] }
    sections.push(opened)
    return opened
  }
  if (line.startsWith("## ")) {
    return undefined
  }
  return appendPoint(current, line)
}

/**
 * Appends a matching point to the open section. A line that does not match is ignored.
 */
const appendPoint = (current: OpenBrief | undefined, line: string): OpenBrief | undefined => {
  if (current === undefined) {
    return undefined
  }
  const match = BRIEF_POINT.exec(line)
  const tag = match?.[1]
  const text = match?.[2]
  if (tag === undefined || text === undefined || !isBriefTag(tag)) {
    return current
  }
  current.points.push({ tag, text })
  return current
}

/** Narrows a regex capture to a brief tag. */
const isBriefTag = (tag: string): tag is BriefTagName =>
  tag === "wrong" || tag === "unsure" || tag === "right" || tag === "skim" || tag === "feedback"
