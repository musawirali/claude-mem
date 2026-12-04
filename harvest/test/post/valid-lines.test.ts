import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { ORIGIN_BRIEF, ORIGIN_EDITED, ORIGIN_MINE, SIDE_RIGHT } from "../../src/post/constants.ts"
import { fetchTarget } from "../../src/post/fetch-target.ts"
import { placeComments } from "../../src/post/place-comments.ts"
import { linesByPath, validNewLines } from "../../src/post/valid-lines.ts"
import { scriptedGh } from "./fake-gh.ts"

describe("patch lines", () => {
  test("keeps context and added lines across hunks, and skips deletions", () => {
    const patch = [
      "@@ -1,4 +1,5 @@",
      " line1",
      "-line2",
      "+line2 changed",
      " line3",
      "+added",
      " line4",
      "@@ -20,2 +21,2 @@ fn",
      " context",
      "-old",
      "+new",
      "\\ No newline at end of file",
    ].join("\n")
    expect([...validNewLines(patch)].sort((left, right) => left - right)).toEqual([1, 2, 3, 4, 5, 21, 22])
    expect(validNewLines(patch).has(23)).toBe(false)
  })

  test("a deletions-only hunk and a missing patch have no new-side lines", () => {
    expect(validNewLines("@@ -8,2 +8,0 @@\n-a\n-b\n").size).toBe(0)
    expect(validNewLines("@@ -4,1 +3,0 @@\n-only\n").size).toBe(0)
    expect(validNewLines(null).size).toBe(0)
    expect(validNewLines("").size).toBe(0)
  })

  test("the no-newline marker does not become a line or shift the next one", () => {
    const lines = validNewLines("@@ -1,1 +1,1 @@\n-old\n+new\n\\ No newline at end of file\n")
    expect(lines.has(1)).toBe(true)
    expect(lines.has(2)).toBe(false)
    expect([...validNewLines("@@ -1 +1 @@\n-old\n+new\n")]).toEqual([1])
  })

  test("a changed file does not keep previousFilename", async () => {
    const fake = scriptedGh()
    const target = await Effect.runPromise(fetchTarget(fake.spawner, { log: () => Effect.void }, {
      owner: "example-org",
      repo: "example-repo",
      number: 12,
    }))
    const renamed = target.files.find((file) => file.filename === "new.ts")
    expect(renamed).toBeDefined()
    expect(renamed !== undefined && "previousFilename" in renamed).toBe(false)
  })

  test("a renamed file is keyed by its new path", () => {
    const lines = linesByPath([{ filename: "new.ts", patch: "@@ -1 +1 @@\n+next\n" }])
    expect(lines.get("new.ts")?.has(1)).toBe(true)
    expect(lines.has("old.ts")).toBe(false)
  })

  test("comments on a missing patch, a deletion, or the old rename path go in the body", () => {
    const lines = linesByPath([
      { filename: "new.ts", patch: "@@ -1 +1 @@\n+next\n" },
      { filename: "bin.dat", patch: null },
      { filename: "gone.ts", patch: "@@ -3,1 +3,0 @@\n-only\n" },
    ])
    const placed = placeComments("Sum", [
      { path: "new.ts", line: 1, origin: ORIGIN_BRIEF, text: "inline" },
      { path: "old.ts", line: 1, origin: ORIGIN_MINE, text: "old path" },
      { path: "bin.dat", line: 4, origin: ORIGIN_EDITED, text: "binary" },
      { path: "gone.ts", line: 3, origin: ORIGIN_BRIEF, text: "deleted" },
    ], lines)
    expect(placed.inline).toBe(1)
    expect(placed.inBody).toBe(3)
    expect(placed.comments).toEqual([{ path: "new.ts", line: 1, side: SIDE_RIGHT, body: "inline" }])
    expect(placed.body).toBe("Sum\n`old.ts:1`: old path\n`bin.dat:4`: binary\n`gone.ts:3`: deleted")
  })
})
