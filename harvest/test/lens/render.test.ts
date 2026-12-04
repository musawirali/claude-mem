import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { DateTime } from "effect"
import { renderLens, tuningShows } from "../../src/lens/apply/render.ts"
import { utcMidnight } from "../../src/lens/dates.ts"
import { emptyLens } from "../../src/lens/model/lens-document.ts"
import type { Evidence, LensDocument, Rule, Tuning } from "../../src/lens/model/lens-document.ts"
import { PREVIOUS, sampleDocument } from "./fixtures/sample-lens.ts"
import { TODAY } from "./support/run.ts"

const GOLDEN = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "review-lens.md")

/** A UTC date `days` before today. */
const daysBefore = (days: number): string => {
  const start = utcMidnight(TODAY)
  if (start === undefined) {
    throw new Error(TODAY)
  }
  return DateTime.formatIsoDateUtc(DateTime.subtract(start, { days }))
}

/** One held organic evidence entry. */
const held = (pr: number, date: string): Evidence => ({ pr, date, outcome: "held", source: "organic" })

/** The empty document plus the fields a test wants to replace. */
const lens = (patch: Partial<LensDocument>): LensDocument => ({ ...emptyLens("example-org/example-repo", TODAY), ...patch })

describe("render", () => {
  test("creates an empty My rules section and keeps every heading", () => {
    const rendered = renderLens(emptyLens("example-org/example-repo", TODAY), undefined, TODAY)
    expect(rendered).toContain("## My rules\n\n## What I check\n\n## Candidates\n\n## Standing decisions\n\n## Brief tuning\n\n## Weakened\n")
    expect(rendered.startsWith("---\ntitle: Review lens — example-org/example-repo\n")).toBe(true)
    expect(rendered).toContain("prs_reviewed: 0\n")
    const approved = renderLens(lens({
      processed: { "1": "a", "2": "b", "3": "c", "4": "d", "5": "e" },
    }), undefined, TODAY)
    expect(approved).toContain("prs_reviewed: 5\n")
    expect(rendered).toContain(
      'What I look for when I review example-org/example-repo, learned from the reviews I post. Everything below "My rules" is rebuilt after each sync; write your own rules under "My rules".\n',
    )
  })

  test("quotes a repo that is not a plain YAML scalar", () => {
    const rendered = renderLens(emptyLens("a:b", TODAY), undefined, TODAY)
    expect(rendered).toContain('title: "Review lens — a:b"\n')
    expect(rendered).toContain('project: "a:b"\n')
  })

  test("preserves My rules bytes, including nested headings and trailing spaces", () => {
    const rendered = renderLens(sampleDocument(), PREVIOUS, TODAY)
    expect(rendered.includes("# leftover")).toBe(false)
    expect(rendered.includes("## Other")).toBe(false)
    expect(rendered.includes("should not survive")).toBe(false)
    expect(rendered).toContain("## My rules\n- Check the lock order.  \n### Nested\nkeep this trailing space \n\n")
    expect(rendered).toContain("prs_reviewed: 2\n")
    expect(rendered).toContain(
      "1. Check the transaction boundary. Seen 5, last 2026-12-01. [[example-org--example-repo-pr-20]] [[example-org--example-repo-pr-18]] [[example-org--example-repo-pr-17]]\n",
    )
    expect(rendered).toContain("2. Name the lock order. Seen 2, last 2026-10-01. [[example-org--example-repo-pr-9]] [[example-org--example-repo-pr-8]]\n")
    expect(rendered).toContain("- Ask why this cache exists. Last 2026-11-01. [[example-org--example-repo-pr-7]]\n")
    expect(rendered).toContain("- 2026-12-01: Use Effect for this boundary. [[example-org--example-repo-pr-20]]\n")
    expect(rendered).toContain("- 2026-11-01: Keep the lock order. [[example-org--example-repo-pr-7]]\n")
    expect(rendered).toContain("- Look for: Missing index. (2\u00d7)\n")
    expect(rendered).toContain("- Skip: Generated file. (1\u00d7)\n")
    expect(rendered).toContain("- Style: Name the invariant. (1\u00d7)\n")
    expect(rendered.includes("One inferred hint.")).toBe(false)
    expect(rendered).toContain(
      "3. Flag a missing index. Seen 2, last 2026-09-03. [[example-org--example-repo-pr-1]] [[example-org--example-repo-pr-2]]\n",
    )
    expect(rendered).toContain("- Require a migration rollback. conceded in [[example-org--example-repo-pr-6]] [[example-org--example-repo-pr-5]]\n")
    expect(rendered.includes("not raised since")).toBe(false)
  })

  test("matches the reviewed golden file", () => {
    expect(renderLens(sampleDocument(), PREVIOUS, TODAY)).toBe(readFileSync(GOLDEN, "utf8"))
  })

  test("uses concession text for a weakened rule", () => {
    const document = lens({
      rules: [{
        id: "r-1",
        statement: "Both reasons.",
        evidence: [held(1, "2026-09-03"), { pr: 2, date: "2026-09-03", outcome: "conceded", source: "organic" }, { pr: 3, date: "2026-09-01", outcome: "conceded", source: "organic" }],
      }],
    })
    const rendered = renderLens(document, undefined, TODAY)
    expect(rendered).toContain("- Both reasons. conceded in [[example-org--example-repo-pr-2]] [[example-org--example-repo-pr-3]]\n")
    expect(rendered.includes("not raised since")).toBe(false)
  })

  test("shows a look-for at two inferred PRs and a skip only from feedback", () => {
    const document = lens({
      tuning: [
        tune("t-1", "look-for", "one inferred", ["inferred"]),
        tune("t-2", "look-for", "two inferred", ["inferred", "inferred"]),
        tune("t-3", "look-for", "one feedback", ["feedback"]),
        tune("t-4", "skip", "skip inferred", ["inferred", "inferred"]),
        tune("t-5", "skip", "skip feedback", ["feedback"]),
        tune("t-6", "style", "style inferred", ["inferred"]),
        tune("t-7", "style", "style feedback", ["feedback"]),
      ],
    })
    const rendered = renderLens(document, undefined, TODAY)
    const hidden = document.tuning[0]
    expect(hidden === undefined ? true : tuningShows(hidden)).toBe(false)
    expect(rendered.includes("one inferred")).toBe(false)
    expect(rendered.includes("skip inferred")).toBe(false)
    expect(rendered.includes("style inferred")).toBe(false)
    expect(rendered).toContain("- Look for: two inferred (2\u00d7)\n")
    expect(rendered).toContain("- Look for: one feedback (1\u00d7)\n")
    expect(rendered).toContain("- Skip: skip feedback (1\u00d7)\n")
    expect(rendered).toContain("- Style: style feedback (1\u00d7)\n")
    const look = rendered.indexOf("- Look for:")
    const skip = rendered.indexOf("- Skip:")
    const style = rendered.indexOf("- Style:")
    expect(look).toBeGreaterThan(-1)
    expect(look).toBeLessThan(skip)
    expect(skip).toBeLessThan(style)
  })
})

describe("render caps", () => {
  test("shows 25 active rules and drops the lowest score", () => {
    const rules: Rule[] = Array.from({ length: 26 }, (_, index) => ({
      id: `r-${index + 1}`,
      statement: `Active ${index}`,
      evidence: [held(index + 1, TODAY), held(index + 100, daysBefore(index))],
    }))
    const rendered = renderLens(lens({ rules, nextIds: { rule: 27, decision: 1, tuning: 1 } }), undefined, TODAY)
    const lines = rendered.split("\n").filter((line) => /^\d+\. Active /.test(line))
    expect(lines).toHaveLength(25)
    expect(lines[0] ?? "").toContain("Active 0")
    expect(rendered.includes("Active 25")).toBe(false)
  })

  test("shows 15 candidates and drops the oldest", () => {
    const rules: Rule[] = Array.from({ length: 16 }, (_, index) => ({
      id: `r-${index + 1}`,
      statement: `Candidate ${index}`,
      evidence: [held(index + 1, daysBefore(index))],
    }))
    const rendered = renderLens(lens({ rules, nextIds: { rule: 17, decision: 1, tuning: 1 } }), undefined, TODAY)
    const lines = rendered.split("\n").filter((line) => line.startsWith("- Candidate "))
    expect(lines).toHaveLength(15)
    expect(rendered.includes("Candidate 15")).toBe(false)
    expect(lines[0] ?? "").toContain("Candidate 0")
  })

  test("shows 15 decisions, newest first", () => {
    const decisions = Array.from({ length: 16 }, (_, index) => ({
      id: `d-${index + 1}`,
      statement: `Decision ${index}`,
      date: daysBefore(16 - index),
      pr: index + 1,
      scopes: [],
    }))
    const rendered = renderLens(lens({ decisions, nextIds: { rule: 1, decision: 17, tuning: 1 } }), undefined, TODAY)
    const lines = rendered.split("\n").filter((line) => line.includes("Decision "))
    expect(lines).toHaveLength(15)
    expect(lines[0] ?? "").toContain("Decision 15")
    expect(rendered.includes("Decision 0")).toBe(false)
  })

  test("shows 20 tuning lines and drops the one with the least evidence", () => {
    const tuning: Tuning[] = Array.from({ length: 21 }, (_, index) => ({
      id: `t-${index + 1}`,
      kind: "look-for",
      statement: `Tune ${21 - index}`,
      evidence: repeatFeedback(21 - index),
    }))
    const rendered = renderLens(lens({ tuning, nextIds: { rule: 1, decision: 1, tuning: 22 } }), undefined, TODAY)
    const lines = rendered.split("\n").filter((line) => line.startsWith("- Look for:"))
    expect(lines).toHaveLength(20)
    expect(lines[0] ?? "").toContain("Tune 21")
    expect(rendered.includes("Tune 1 (")).toBe(false)
  })

  test("orders weakened rules by id when the newest evidence date ties", () => {
    const weakened = (id: string): Rule => ({
      id,
      statement: `Weak ${id}`,
      evidence: [
        { pr: 1, date: "2026-12-01", outcome: "conceded", source: "organic" },
        { pr: 2, date: "2026-12-01", outcome: "conceded", source: "organic" },
      ],
    })
    const rendered = renderLens(lens({
      rules: [weakened("r-10"), weakened("r-2")],
      nextIds: { rule: 11, decision: 1, tuning: 1 },
    }), undefined, TODAY)
    const lower = rendered.indexOf("Weak r-2")
    const higher = rendered.indexOf("Weak r-10")
    expect(lower).toBeGreaterThan(-1)
    expect(lower).toBeLessThan(higher)
  })

  test("quotes YAML values that would not round-trip as strings", () => {
    expect(renderLens(emptyLens("true", TODAY), undefined, TODAY)).toContain("project: \"true\"\n")
    expect(renderLens(emptyLens("123", TODAY), undefined, TODAY)).toContain("project: \"123\"\n")
    expect(renderLens(emptyLens("-web", TODAY), undefined, TODAY)).toContain("project: \"-web\"\n")
    expect(renderLens(emptyLens(" yes", TODAY), undefined, TODAY)).toContain("project: \" yes\"\n")
    expect(renderLens(emptyLens("example-org/example-repo", TODAY), undefined, TODAY)).toContain("project: example-org/example-repo\n")
  })

  test("keeps My rules across a fenced heading, a near-miss heading, and CRLF", () => {
    const fenced = [
      "## My rules",
      "before",
      "```",
      "## Setup",
      "still mine",
      "```",
      "~~~",
      "## Also fenced",
      "still fenced",
      "~~~",
      "after fence",
      "",
      "## What I check",
      "gone",
      "",
    ].join("\n")
    const fencedRender = renderLens(emptyLens("example-org/example-repo", TODAY), fenced, TODAY)
    expect(fencedRender).toContain("still mine")
    expect(fencedRender).toContain("still fenced")
    expect(fencedRender).toContain("after fence")
    expect(fencedRender.includes("gone")).toBe(false)
    const near = ["## My ruleset", "wipe me", "## My rules", "keep this", "## Other", "drop"].join("\n")
    const nearRender = renderLens(emptyLens("example-org/example-repo", TODAY), near, TODAY)
    expect(nearRender).toContain("keep this")
    expect(nearRender.includes("wipe me")).toBe(false)
    const crlf = "## My rules\r\nkeep\r\n"
    const crlfRender = renderLens(emptyLens("example-org/example-repo", TODAY), crlf, TODAY)
    expect(crlfRender).toContain("## My rules\r\nkeep\r\n\r\n## What I check")
    expect(crlfRender.includes("## My rules\r\nkeep\r\n\n## What I check")).toBe(false)
    const blank = "## My rules\r\nkeep\r\n\r\n"
    expect(renderLens(emptyLens("example-org/example-repo", TODAY), blank, TODAY)).toContain("## My rules\r\nkeep\r\n\r\n## What I check")
  })
})

/** A tuning line with one evidence entry per source, in order. */
const tune = (
  id: string,
  kind: Tuning["kind"],
  statement: string,
  sources: readonly Tuning["evidence"][number]["source"][],
): Tuning => ({
  id,
  kind,
  statement,
  evidence: sources.map((source, index) => ({ pr: index + 1, date: TODAY, source })),
})

/** `count` feedback entries on distinct PRs. */
const repeatFeedback = (count: number): Tuning["evidence"] => {
  const evidence: Tuning["evidence"][number][] = []
  for (let pr = 1; pr <= count; pr += 1) {
    evidence.push({ pr, date: TODAY, source: "feedback" })
  }
  return evidence
}
