import { describe, expect, test } from "bun:test"
import { ageDays } from "../../src/lens/dates.ts"
import { scoreRule, byScore } from "../../src/lens/apply/score.ts"
import { ruleStatus } from "../../src/lens/apply/status.ts"
import type { Evidence, Rule } from "../../src/lens/model/lens-document.ts"
import { TODAY } from "./support/run.ts"

/** One evidence entry. */
const evidence = (
  pr: number,
  date: string,
  outcome: Evidence["outcome"],
  source: Evidence["source"],
): Evidence => ({ pr, date, outcome, source })

/** A rule with the given evidence. */
const rule = (id: string, entries: readonly Evidence[]): Rule => ({
  id,
  statement: `Rule ${id}`,
  evidence: [...entries],
})

describe("age and score", () => {
  test("counts whole UTC days, with the contract boundaries on 2026-12-03", () => {
    expect(ageDays("2026-12-03", TODAY)).toBe(0)
    expect(ageDays("2026-09-04", TODAY)).toBe(90)
    expect(ageDays("2026-09-03", TODAY)).toBe(91)
    expect(ageDays("2026-08-05", TODAY)).toBe(120)
    expect(ageDays("2026-08-04", TODAY)).toBe(121)
    expect(ageDays("2026-06-06", TODAY)).toBe(180)
    expect(ageDays("2026-06-05", TODAY)).toBe(181)
  })

  test("scores held and unknown evidence and ignores concessions", () => {
    expect(scoreRule(rule("r-1", [evidence(1, TODAY, "held", "organic")]), TODAY)).toBe(1)
    expect(scoreRule(rule("r-1", [evidence(1, "2025-12-03", "held", "organic")]), TODAY)).toBe(0.5)
    expect(scoreRule(rule("r-1", [evidence(1, TODAY, "held", "brief")]), TODAY)).toBe(0.5)
    expect(scoreRule(rule("r-1", [evidence(1, TODAY, "unknown", "organic")]), TODAY)).toBe(1)
    expect(scoreRule(rule("r-1", [evidence(1, TODAY, "conceded", "organic")]), TODAY)).toBe(0)
    expect(scoreRule(rule("r-1", [evidence(1, "2026-12-04", "held", "organic")]), TODAY)).toBe(1)
  })

  test("orders by score, then newest evidence, then lower id", () => {
    const freshOrganic = rule("r-2", [
      evidence(1, TODAY, "held", "organic"),
      evidence(2, TODAY, "held", "organic"),
    ])
    const freshBrief = rule("r-3", [
      evidence(3, TODAY, "held", "brief"),
      evidence(4, TODAY, "held", "brief"),
    ])
    const oldOrganic = rule("r-1", [
      evidence(5, "2025-12-03", "held", "organic"),
      evidence(6, "2025-12-03", "held", "organic"),
    ])
    const tiedOlder = rule("r-9", [evidence(7, "2026-12-01", "held", "organic")])
    const tiedNewer = rule("r-8", [evidence(8, "2026-12-02", "held", "organic")])
    const ranked = [oldOrganic, freshBrief, freshOrganic].sort(byScore(TODAY))
    expect(ranked.map((item) => item.id)).toEqual(["r-2", "r-3", "r-1"])
    expect(scoreRule(freshBrief, TODAY)).toBe(scoreRule(oldOrganic, TODAY))
    const tied = [tiedOlder, tiedNewer].sort(byScore(TODAY))
    expect(tied.map((item) => item.id)).toEqual(["r-8", "r-9"])
    const same = [rule("r-10", [evidence(9, TODAY, "held", "organic")]), rule("r-2", [evidence(10, TODAY, "held", "organic")])]
    expect(same.sort(byScore(TODAY)).map((item) => item.id)).toEqual(["r-2", "r-10"])
  })
})

describe("rule status", () => {
  test("keeps a two-PR rule active after three years", () => {
    const untouched = rule("r-1", [
      evidence(1, "2023-12-03", "held", "organic"),
      evidence(2, "2023-12-03", "held", "organic"),
    ])
    expect(ageDays("2023-12-03", TODAY)).toBeGreaterThan(365 * 3)
    expect(ruleStatus(untouched, TODAY)).toBe("active")
  })

  test("weakens when two concessions outnumber held PRs", () => {
    const conceded = rule("r-1", [
      evidence(1, "2026-12-01", "conceded", "organic"),
      evidence(2, "2026-12-02", "conceded", "brief"),
      evidence(3, "2026-12-02", "held", "organic"),
    ])
    const heldWins = rule("r-1", [
      evidence(1, "2026-12-01", "conceded", "organic"),
      evidence(2, "2026-12-02", "held", "organic"),
      evidence(3, "2026-12-02", "held", "organic"),
    ])
    expect(ruleStatus(conceded, TODAY)).toBe("weakened")
    expect(ruleStatus(heldWins, TODAY)).toBe("active")
  })

  test("keeps an old candidate and deletes a weakened rule only after 180 days", () => {
    const oldCandidate = rule("r-1", [evidence(1, "2023-12-03", "held", "organic")])
    const keptWeak = rule("r-1", [
      evidence(1, "2026-06-06", "conceded", "organic"),
      evidence(2, "2026-06-06", "conceded", "organic"),
    ])
    const droppedWeak = rule("r-1", [
      evidence(1, "2026-06-05", "conceded", "organic"),
      evidence(2, "2026-06-05", "conceded", "organic"),
    ])
    const oldHeld = rule("r-1", [
      evidence(1, "2026-06-05", "held", "organic"),
      evidence(2, "2026-06-05", "held", "organic"),
    ])
    expect(ruleStatus(oldCandidate, TODAY)).toBe("candidate")
    expect(ruleStatus(keptWeak, TODAY)).toBe("weakened")
    expect(ruleStatus(droppedWeak, TODAY)).toBe("delete")
    expect(ruleStatus(oldHeld, TODAY)).toBe("active")
    expect(ruleStatus(rule("r-1", []), TODAY)).toBe("delete")
  })

  test("does not count two outcomes on one PR as two PRs", () => {
    const single = rule("r-1", [
      evidence(1, "2026-12-01", "conceded", "organic"),
      evidence(1, "2026-12-02", "conceded", "organic"),
    ])
    expect(ruleStatus(single, TODAY)).toBe("candidate")
  })
})
