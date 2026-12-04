import { describe, expect, test } from "bun:test"
import { repoKey } from "../../src/identity/repo-key.ts"
import { repoKeyFromUrl } from "../../src/identity/remote-key.ts"
import {
  briefRelativePath,
  briefStateName,
  harvestJsonName,
  lensRelativePath,
  noteRelativePath,
} from "../../src/vault/note-path.ts"
import { keyRows } from "./fixtures.ts"

describe("repo key", () => {
  test("matches every remote in repo-keys.tsv", () => {
    const rows = keyRows()
    expect(rows.length).toBeGreaterThan(10)
    for (const row of rows) {
      expect(repoKeyFromUrl(row.url)).toBe(row.key === "" ? null : row.key)
    }
  })

  test("rejects names that are not a single safe segment", () => {
    expect(repoKey("Example-Repo")).toBe("example-repo")
    expect(repoKey("  Widget  ")).toBe("widget")
    expect(repoKey("")).toBe("")
    expect(repoKey(".")).toBe("")
    expect(repoKey("..")).toBe("")
    expect(repoKey("My Repo")).toBe("")
    expect(repoKey("foo@bar")).toBe("")
  })

  test("lowercases vault and state paths", () => {
    expect(noteRelativePath("Example-Repo", 12)).toBe("20-Projects/example-repo/reviews/example-repo-pr-12.md")
    expect(briefRelativePath("Example-Repo", 12)).toBe("20-Projects/example-repo/reviews/example-repo-pr-12-brief.md")
    expect(lensRelativePath("Widget")).toBe("20-Projects/widget/review-lens.md")
    expect(harvestJsonName("Widget", 3)).toBe("widget-3.json")
    expect(briefStateName("Widget", 3, "since-abc1234.diff")).toBe("widget-3-since-abc1234.diff")
  })
})
