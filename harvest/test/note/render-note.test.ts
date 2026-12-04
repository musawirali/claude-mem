import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { BODY_CUT_SUFFIX, BODY_MAX_CHARS, FILE_LIST_CAP } from "../../src/constants.ts"
import { buildHarvested } from "../../src/model/build-harvested.ts"
import { cutBody } from "../../src/note/cut-body.ts"
import { renderFiles } from "../../src/note/render-files.ts"
import { renderHarvested } from "../../src/note/render-harvested.ts"
import { samplePull } from "../helpers/sample-pr.ts"

const IGNORE = new Set(["copilot-pull-request-reviewer"])

/**
 * The note the harvester writes for the sample. The brief file is absent.
 */
function renderedSample(): string {
  const doc = buildHarvested(samplePull(), "ada", IGNORE, (text) => text)
  if (doc === null) throw new Error("sample pull has no activity")
  return renderHarvested(doc, false)
}

describe("renderNote", () => {
  test("matches the golden file", () => {
    const golden = readFileSync(new URL("../fixtures/pr-12.md", import.meta.url), "utf8")
    expect(renderedSample()).toBe(golden)
  })

  test("is byte-identical when rendered twice", () => {
    expect(renderedSample()).toBe(renderedSample())
  })

  test("links the brief only when that file exists", () => {
    const doc = buildHarvested(samplePull(), "ada", IGNORE, (text) => text)
    if (doc === null) throw new Error("sample pull has no activity")
    expect(renderHarvested(doc, false).includes("brief")).toBe(false)
    expect(renderHarvested(doc, true).includes("[[acme--widget-pr-12-brief|brief]]")).toBe(true)
  })

  test("cuts a body at 4000 characters", () => {
    const body = "a".repeat(BODY_MAX_CHARS + 1)
    expect(cutBody(body)).toBe(`${"a".repeat(BODY_MAX_CHARS)}${BODY_CUT_SUFFIX}`)
  })

  test("caps the file list at 300", () => {
    const files = Array.from({ length: FILE_LIST_CAP + 2 }, (_, index) => ({
      path: `f${String(index).padStart(3, "0")}.ts`,
      additions: 1,
      deletions: 0,
    }))
    const text = renderFiles(files)
    expect(text.includes("f300.ts")).toBe(false)
    expect(text.endsWith("- \u2026and 2 more")).toBe(true)
  })
})
