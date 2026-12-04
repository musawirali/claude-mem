import { describe, expect, test } from "bun:test"
import { rankRelated } from "../../src/memory/rank-related.ts"
import { relatedScore } from "../../src/memory/related-score.ts"
import type { HarvestedPr } from "../../src/model/harvested-pr.ts"

/**
 * A harvested pull request with one thread per file.
 */
function doc(number: number, files: readonly string[], activity: string): HarvestedPr {
  return {
    owner: "acme",
    repo: "widget",
    number,
    title: "t",
    myVerdict: "COMMENTED",
    myLastActivity: activity,
    files: files.map((path) => ({ path, additions: 1, deletions: 0 })),
    reviews: [],
    threads: files.map((path) => ({
      path,
      line: 4,
      isResolved: true,
      isOutdated: false,
      comments: [{ who: "me", createdAt: activity, body: `note on ${path}` }],
    })),
    issueComments: [],
  }
}

describe("related notes", () => {
  test("a shared path scores 1 and a shared parent directory scores 0.5 once", () => {
    expect(relatedScore(["src/a.ts"], ["src/a.ts"])).toBe(1.5)
    expect(relatedScore(["src/a.ts"], ["src/b.ts"])).toBe(0.5)
    expect(relatedScore(["src/a.ts", "src/b.ts"], ["src/a.ts", "src/c.ts"])).toBe(1.5)
    expect(relatedScore(["README.md"], ["src/a.ts"])).toBe(0)
  })

  test("ranks by score, then my last activity, and keeps threads on the overlap only", () => {
    const current = doc(1, ["src/a.ts", "lib/b.ts"], "2026-12-03")
    const exact = doc(2, ["src/a.ts", "other/c.ts"], "2026-12-01")
    const parent = doc(3, ["src/d.ts"], "2026-12-02")
    const none = doc(4, ["docs/readme.md"], "2026-12-04")
    const ranked = rankRelated(current, [none, parent, exact, current])
    expect(ranked.map((item) => item.pr)).toEqual([2, 3])
    expect(ranked[0]?.overlap).toBe(1.5)
    expect(ranked[0]?.threads.map((thread) => thread.path)).toEqual(["src/a.ts"])
    expect(ranked[0]?.path).toBe("20-Projects/acme/widget/reviews/acme--widget-pr-2.md")
  })
})
