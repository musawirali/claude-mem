import { describe, expect, test } from "bun:test"
import { BODY_CUT_SUFFIX, BODY_MAX_CHARS } from "../../src/constants.ts"
import { buildHarvested } from "../../src/model/build-harvested.ts"
import { pseudonymize } from "../../src/note/pseudonymize.ts"
import { renderHarvested } from "../../src/note/render-harvested.ts"
import { samplePull } from "../helpers/sample-pr.ts"

const IGNORE = new Set(["copilot-pull-request-reviewer"])

describe("mentions", () => {
  test("rewrites the title and every non-participant mention, and leaves code, paths, and email", () => {
    const pr = samplePull()
    const body = [
      "@fbambi @azhaochen see @param and @ada.",
      "Keep @types/node, @org/team, and a@b.com.",
      "Inline `@x` stays.",
      "```",
      "@x",
      "```",
      "Bot @copilot-pull-request-reviewer stays.",
    ].join("\n")
    const withMentions = {
      ...pr,
      title: "Fix (for @yifeiw3) cc @grace",
      reviews: pr.reviews.map((review, index) => index === 0 ? { ...review, body } : review),
    }
    const hidden = pseudonymize(withMentions, "ada", IGNORE, (text) => text)
    const review = hidden.reviews[0]?.body ?? ""
    expect(hidden.title).toBe("Fix (for @someone) cc @author")
    expect(review).toContain("@someone @someone see @someone and @me.")
    expect(review).toContain("@types/node")
    expect(review).toContain("@org/team")
    expect(review).toContain("a@b.com")
    expect(review).toContain("`@x`")
    expect(review.split("```")[1]).toBe("\n@x\n")
    expect(review).toContain("@copilot-pull-request-reviewer")
    const doc = buildHarvested(withMentions, "ada", IGNORE, (text) => text)
    if (doc === null) throw new Error("sample pull has no activity")
    expect(doc.title).toBe("Fix (for @someone) cc @author")
    expect(renderHarvested(doc, false).includes("@yifeiw3")).toBe(false)
    expect(renderHarvested(doc, false).includes("@grace")).toBe(false)
  })
})

describe("harvested bodies", () => {
  test("the harvested JSON keeps a body the note cuts at 4000", () => {
    const pr = samplePull()
    const body = "n".repeat(BODY_MAX_CHARS + 500)
    const long = {
      ...pr,
      reviews: pr.reviews.map((review, index) => index === 0 ? { ...review, body } : review),
    }
    const doc = buildHarvested(long, "ada", IGNORE, (text) => text)
    if (doc === null) throw new Error("sample pull has no activity")
    expect(doc.reviews[0]?.body.length).toBe(BODY_MAX_CHARS + 500)
    const note = renderHarvested(doc, false)
    expect(note.includes(`${"n".repeat(BODY_MAX_CHARS)}${BODY_CUT_SUFFIX}`)).toBe(true)
    expect(note.includes("n".repeat(BODY_MAX_CHARS + 1))).toBe(false)
  })
})
