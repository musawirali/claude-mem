import { describe, expect, test } from "bun:test"
import { quoteYaml, yamlScalar } from "../../src/note/yaml-quote.ts"
import { renderFrontmatter } from "../../src/note/render-frontmatter.ts"
import { selectActivity } from "../../src/run/select-activity.ts"
import { samplePull } from "../helpers/sample-pr.ts"

describe("yaml", () => {
  test("quotes titles that contain a colon, a quote, or a hash", () => {
    expect(quoteYaml('PR #12: Fix: handle "a" #1')).toBe('"PR #12: Fix: handle \\"a\\" #1"')
    const pr = samplePull()
    const activity = selectActivity(pr, "ada", new Set(["copilot-pull-request-reviewer"]))
    if (activity === null) throw new Error("sample pull has no activity")
    const frontmatter = renderFrontmatter(pr, activity)
    expect(frontmatter.includes('title: "PR #12: Fix: handle \\"a\\" #1"')).toBe(true)
  })

  test("leaves a URL bare", () => {
    expect(yamlScalar("https://github.com/acme/widget/pull/12")).toBe("https://github.com/acme/widget/pull/12")
  })
})
