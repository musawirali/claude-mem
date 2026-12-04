import { describe, expect, test } from "bun:test"
import { BRIEF_DIFF_MS } from "../../src/constants.ts"
import { staleDiffNames } from "../../src/brief/stale-diffs.ts"

describe("brief diffs", () => {
  test("deletes diff files older than 14 days and leaves newer files", () => {
    const now = 20 * 24 * 60 * 60 * 1000
    const names = staleDiffNames([
      { name: "widget-1-aaaaaaa.diff", mtimeMs: now - BRIEF_DIFF_MS - 1 },
      { name: "widget-1-bbbbbbb.diff", mtimeMs: now - BRIEF_DIFF_MS },
      { name: "notes.txt", mtimeMs: 0 },
    ], now)
    expect(names).toEqual(["widget-1-aaaaaaa.diff"])
  })
})
