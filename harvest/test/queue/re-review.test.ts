import { describe, expect, test } from "bun:test"
import { reReview } from "../../src/queue/re-review.ts"

const APPROVED = { state: "APPROVED", submittedAt: "2026-12-01T00:00:00Z", commitOid: "aaa" }

describe("reReview", () => {
  test("counts commits after the reviewed commit, or by date when that commit is not in the page", () => {
    expect(reReview([], [])).toBeNull()
    expect(reReview([APPROVED], [
      { oid: "aaa", date: "2026-12-01T00:00:00Z" },
      { oid: "bbb", date: "2026-12-02T00:00:00Z" },
    ])).toEqual({ myLastVerdict: "APPROVED", at: "2026-12-01T00:00:00Z", commitsSince: 1 })
    expect(reReview([{ ...APPROVED, commitOid: "missing" }], [
      { oid: "old", date: "2026-11-01T00:00:00Z" },
      { oid: "new", date: "2026-12-02T00:00:00Z" },
    ])?.commitsSince).toBe(1)
  })
})
