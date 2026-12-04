import { describe, expect, test } from "bun:test"
import { encodeLens } from "../../src/lens/apply/encode-lens.ts"
import { mergeLens } from "../../src/lens/apply/merge.ts"
import { rejectionReason } from "../../src/lens/apply/validate.ts"
import type { BatchInput } from "../../src/lens/model/batch-input.ts"
import { ruleStatus } from "../../src/lens/apply/status.ts"
import type { ClassifierItem, ClassifierOutput } from "../../src/lens/model/classifier-output.ts"
import { emptyLens } from "../../src/lens/model/lens-document.ts"
import type { LensDocument } from "../../src/lens/model/lens-document.ts"
import { TODAY } from "./support/run.ts"

/** A classifier file with no housekeeping. */
const output = (
  prs: ClassifierOutput["prs"],
  merges: ClassifierOutput["merges"] = [],
  rewords: ClassifierOutput["rewords"] = [],
): ClassifierOutput => ({ repo: "example-repo", prs, rewords, merges })

/** One new style tuning item. */
const styleItem = (source: "feedback" | "inferred"): ClassifierItem => ({
  type: "tuning",
  newKey: "s1",
  kind: "style",
  statement: "Name the invariant.",
  source,
})

/** One new organic rule item. */
const fresh = (
  statement: string,
  outcome: "held" | "conceded" | "unknown" = "held",
  source: "organic" | "brief" = "organic",
): ClassifierItem => ({
  type: "rule",
  newKey: "n1",
  statement,
  outcome,
  source,
})

/** Applies a file to an empty lens. */
const learn = (file: ClassifierOutput, hashes: Readonly<Record<string, string>> = { "1": "h" }): LensDocument =>
  mergeLens(emptyLens("example-repo", TODAY), file, TODAY, hashes)

describe("merge", () => {
  test("drops a brief-only new rule but still records the PR hash", () => {
    const merged = learn(output([{
      pr: 10,
      date: "2026-12-01",
      items: [fresh("From the brief only.", "held", "brief")],
    }]), { "10": "hash" })
    expect(merged.rules).toEqual([])
    expect(merged.processed["10"]).toBe("hash")
  })

  test("promotes a candidate to active when a second PR cites the same rule", () => {
    const first = learn(output([{
      pr: 10,
      date: "2026-12-01",
      items: [fresh("Check transactions.")],
    }]), { "10": "a" })
    expect(ruleStatus(first.rules[0] ?? fail("missing"), TODAY)).toBe("candidate")
    const second = mergeLens(first, output([{
      pr: 11,
      date: "2026-12-02",
      items: [{ type: "rule", ruleId: "r-1", outcome: "held", source: "organic" }],
    }]), TODAY, { "11": "b" })
    expect(second.rules.map((rule) => rule.id)).toEqual(["r-1"])
    expect(ruleStatus(second.rules[0] ?? fail("missing"), TODAY)).toBe("active")
    expect(second.nextIds.rule).toBe(2)
  })

  test("replaces one PR's outcome without keeping the old evidence", () => {
    const first = learn(output([
      { pr: 10, date: "2026-12-01", items: [fresh("Check transactions.")] },
      { pr: 11, date: "2026-12-02", items: [fresh("Check transactions.")] },
    ]), { "10": "a", "11": "b" })
    const replaced = mergeLens(first, output([{
      pr: 10,
      date: "2026-12-01",
      items: [{ type: "rule", ruleId: "r-1", outcome: "conceded", source: "organic" }],
    }]), TODAY, { "10": "a" })
    const rule = replaced.rules[0] ?? fail("missing")
    const fromTen = rule.evidence.find((entry) => entry.pr === 10)
    expect(fromTen?.outcome).toBe("conceded")
    expect(rule.evidence.filter((entry) => entry.pr === 10)).toHaveLength(1)
    expect(rule.evidence.some((entry) => entry.pr === 11 && entry.outcome === "held")).toBe(true)
  })

  test("keeps old rules and deletes a weakened rule only past 180 days", () => {
    const candidate = learn(output([{ pr: 1, date: "2023-12-03", items: [fresh("Edge.")] }]))
    expect(candidate.rules).toHaveLength(1)
    expect(ruleStatus(candidate.rules[0] ?? fail("missing"), TODAY)).toBe("candidate")
    const untouched = learn(output([
      { pr: 1, date: "2023-12-03", items: [fresh("Edge.")] },
      { pr: 2, date: "2023-12-03", items: [fresh("Edge.")] },
    ]))
    expect(ruleStatus(untouched.rules[0] ?? fail("missing"), TODAY)).toBe("active")
    const kept = learn(output([
      { pr: 1, date: "2026-06-06", items: [fresh("Edge.", "conceded")] },
      { pr: 2, date: "2026-06-06", items: [fresh("Edge.", "conceded")] },
    ]))
    const dropped = learn(output([
      { pr: 1, date: "2026-06-05", items: [fresh("Edge.", "conceded")] },
      { pr: 2, date: "2026-06-05", items: [fresh("Edge.", "conceded")] },
    ]))
    expect(ruleStatus(kept.rules[0] ?? fail("missing"), TODAY)).toBe("weakened")
    expect(dropped.rules).toHaveLength(0)
  })

  test("moves evidence onto the kept rule and replaces a decision", () => {
    const start = seeded()
    const file = output(
      [{
        pr: 9,
        date: "2026-12-01",
        items: [
          fresh("Fresh."),
          { type: "decision", statement: "Newer.", replaces: "d-1" },
        ],
      }],
      [{ keep: "r-1", drop: ["r-2"], statement: "Combined." }],
    )
    const once = mergeLens(start, file, TODAY, { "9": "h" })
    const kept = once.rules.find((rule) => rule.id === "r-1")
    expect(kept?.statement).toBe("Combined.")
    expect(kept?.evidence.map((entry) => entry.pr).sort()).toEqual([1, 2])
    expect(once.rules.some((rule) => rule.id === "r-2")).toBe(false)
    expect(once.decisions.map((decision) => decision.id)).toEqual(["d-2"])
    expect(once.decisions[0]?.statement).toBe("Newer.")
    const twice = mergeLens(once, file, TODAY, { "9": "h" })
    expect(encodeLens(twice)).toBe(encodeLens(once))
  })

  test("keeps the kept rule's evidence when both rules cite the same PR", () => {
    const start: LensDocument = {
      ...emptyLens("example-repo", TODAY),
      rules: [
        { id: "r-1", statement: "Keep.", evidence: [{ pr: 4, date: "2026-12-01", outcome: "held", source: "organic" }] },
        { id: "r-2", statement: "Drop.", evidence: [{ pr: 4, date: "2026-11-01", outcome: "conceded", source: "brief" }] },
      ],
      nextIds: { rule: 3, decision: 1, tuning: 1 },
    }
    const merged = mergeLens(start, output(
      [{ pr: 9, date: "2026-12-02", items: [] }],
      [{ keep: "r-1", drop: ["r-2"], statement: "Combined." }],
    ), TODAY, { "9": "h" })
    const kept = merged.rules.find((rule) => rule.id === "r-1")
    expect(kept?.evidence).toEqual([{ pr: 4, date: "2026-12-01", outcome: "held", source: "organic" }])
  })

  test("applies a reword that is not part of a merge", () => {
    const start: LensDocument = {
      ...emptyLens("example-repo", TODAY),
      rules: [{ id: "r-1", statement: "Old wording.", evidence: [{ pr: 1, date: "2026-12-01", outcome: "held", source: "organic" }] }],
      nextIds: { rule: 2, decision: 1, tuning: 1 },
    }
    const merged = mergeLens(start, output(
      [{ pr: 9, date: "2026-12-02", items: [] }],
      [],
      [{ ruleId: "r-1", statement: "Clearer wording." }],
    ), TODAY, { "9": "h" })
    expect(merged.rules[0]?.statement).toBe("Clearer wording.")
  })

  test("keeps brief and organic evidence that share one newKey", () => {
    const merged = learn(output([
      { pr: 10, date: "2026-12-01", items: [fresh("Check.", "held", "brief")] },
      { pr: 11, date: "2026-12-02", items: [fresh("Check.")] },
    ]), { "10": "a", "11": "b" })
    const rule = merged.rules[0] ?? fail("missing")
    expect(rule.evidence.map((entry) => entry.source).sort()).toEqual(["brief", "organic"])
  })

  test("keeps a brief item that cites an existing rule", () => {
    const start: LensDocument = {
      ...emptyLens("example-repo", TODAY),
      rules: [{ id: "r-1", statement: "Check.", evidence: [{ pr: 1, date: "2026-11-01", outcome: "held", source: "organic" }] }],
      nextIds: { rule: 2, decision: 1, tuning: 1 },
    }
    const merged = mergeLens(start, output([{
      pr: 10,
      date: "2026-12-01",
      items: [{ type: "rule", ruleId: "r-1", outcome: "held", source: "brief" }],
    }]), TODAY, { "10": "h" })
    const evidence = merged.rules[0]?.evidence.find((entry) => entry.pr === 10)
    expect(evidence?.source).toBe("brief")
  })

  test("reuses a freed decision only when the PR and the statement both match", () => {
    const start: LensDocument = {
      ...emptyLens("example-repo", TODAY),
      decisions: [{ id: "d-1", statement: "Use v2.", date: "2026-11-01", pr: 10, scopes: [] }],
      nextIds: { rule: 1, decision: 2, tuning: 1 },
    }
    const merged = mergeLens(start, output([
      { pr: 9, date: "2026-10-01", items: [{ type: "decision", statement: "Use v2." }] },
      { pr: 10, date: "2026-11-01", items: [{ type: "decision", statement: "Use v2." }] },
    ]), TODAY, { "9": "a", "10": "b" })
    expect(merged.decisions.find((decision) => decision.pr === 10)?.id).toBe("d-1")
    expect(merged.decisions.find((decision) => decision.pr === 9)?.id).toBe("d-2")
  })

  test("does not reject a newKey whose statement matches a rule already in the document", () => {
    const document: LensDocument = {
      ...emptyLens("example-repo", TODAY),
      rules: [{ id: "r-1", statement: "Check.", evidence: [{ pr: 1, date: "2026-11-01", outcome: "held", source: "organic" }] }],
      nextIds: { rule: 2, decision: 1, tuning: 1 },
    }
    const input: BatchInput = {
      repo: "example-repo",
      lens: { rules: [], decisions: [], tuning: [] },
      prs: [{
        pr: 10,
        title: "PR 10",
        lastActivity: "2026-12-01",
        verdicts: [],
        threads: [],
        myComments: [],
        briefs: [],
        posted: [],
      }],
    }
    const file = output([{ pr: 10, date: "2026-12-01", items: [fresh("Check.")] }])
    expect(rejectionReason(document, input, file)).toBeUndefined()
    expect(mergeLens(document, file, TODAY, { "10": "h" }).rules).toHaveLength(2)
  })

  test("keeps nextIds stable when a weakened rule is deleted for age", () => {
    const file = output([
      { pr: 10, date: "2026-06-05", items: [fresh("Old.", "conceded")] },
      { pr: 11, date: "2026-06-05", items: [fresh("Old.", "conceded")] },
    ])
    const once = learn(file, { "10": "h", "11": "h" })
    const twice = mergeLens(once, file, TODAY, { "10": "h", "11": "h" })
    expect(once.rules).toEqual([])
    expect(once.nextIds.rule).toBe(1)
    expect(encodeLens(twice)).toBe(encodeLens(once))
  })

  test("keeps a feedback style line and rejects an inferred one", () => {
    const feedback = output([{
      pr: 10,
      date: "2026-12-01",
      items: [styleItem("feedback")],
    }])
    const kept = learn(feedback, { "10": "h" })
    expect(kept.tuning[0]?.kind).toBe("style")
    expect(kept.tuning[0]?.statement).toBe("Name the invariant.")
    const inferred = output([{
      pr: 10,
      date: "2026-12-01",
      items: [styleItem("inferred")],
    }])
    const input: BatchInput = {
      repo: "example-repo",
      lens: { rules: [], decisions: [], tuning: [] },
      prs: [{
        pr: 10,
        title: "PR 10",
        lastActivity: "2026-12-01",
        verdicts: [],
        threads: [],
        myComments: [],
        briefs: [],
        posted: [],
      }],
    }
    expect(rejectionReason(emptyLens("example-repo", TODAY), input, inferred)).toContain("inferred style")
  })

  test("keeps the first two decisions in reply order and ignores the rest on a second apply", () => {
    const file = output([{
      pr: 10,
      date: "2026-12-01",
      items: [
        { type: "decision", statement: "First." },
        fresh("Check."),
        { type: "decision", statement: "Second." },
        { type: "decision", statement: "Third." },
      ],
    }])
    const once = learn(file, { "10": "h" })
    const twice = mergeLens(once, file, TODAY, { "10": "h" })
    expect(once.decisions.map((decision) => decision.statement)).toEqual(["First.", "Second."])
    expect(once.nextIds.decision).toBe(3)
    expect(once.rules).toHaveLength(1)
    expect(encodeLens(twice)).toBe(encodeLens(once))
  })
})

/** A lens with two rules and one decision, ready to merge. */
const seeded = (): LensDocument => ({
  ...emptyLens("example-repo", TODAY),
  rules: [
    { id: "r-1", statement: "Keep.", evidence: [{ pr: 1, date: "2026-11-01", outcome: "held", source: "organic" }] },
    { id: "r-2", statement: "Drop.", evidence: [{ pr: 2, date: "2026-11-02", outcome: "held", source: "organic" }] },
  ],
  decisions: [{ id: "d-1", statement: "Old.", date: "2026-11-01", pr: 1, scopes: [] }],
  nextIds: { rule: 3, decision: 2, tuning: 1 },
})

/** Stops a test when a rule that must exist was deleted. */
const fail = (message: string): never => {
  throw new Error(message)
}
