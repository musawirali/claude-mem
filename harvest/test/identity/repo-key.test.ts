import { describe, expect, test } from "bun:test"
import { projectKeyFromRemotes } from "../../src/identity/remote-order.ts"
import { repoKey } from "../../src/identity/repo-key.ts"
import { repoKeyFromUrl } from "../../src/identity/remote-key.ts"
import {
  briefRelativePath,
  briefStateName,
  harvestJsonName,
  lensRelativePath,
  noteRelativePath,
} from "../../src/vault/note-path.ts"
import { keyRows, remoteOrderRows } from "./fixtures.ts"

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

  test("rejects a bracketed host with an extra bracket and an embedded line break", () => {
    expect(repoKeyFromUrl("https://github.com/acme/shop.git")).toBe("acme/shop")
    expect(repoKeyFromUrl("https://[a[b]/acme/shop")).toBeNull()
    expect(repoKeyFromUrl("https://github.com/bad\nline/acme/shop")).toBeNull()
    expect(repoKeyFromUrl("https://github.com/bad\rline/acme/shop")).toBeNull()
  })

  test("follows remote-order.tsv", () => {
    const rows = remoteOrderRows()
    expect(rows.length).toBeGreaterThan(5)
    for (const row of rows) {
      expect(projectKeyFromRemotes(row.remotes, row.ghResolved)).toBe(row.key === "" ? null : row.key)
    }
  })

  test("lowercases vault and state paths under the owner", () => {
    expect(noteRelativePath("Acme", "Example-Repo", 12)).toBe("20-Projects/acme/example-repo/reviews/acme--example-repo-pr-12.md")
    expect(briefRelativePath("Acme", "Example-Repo", 12)).toBe("20-Projects/acme/example-repo/reviews/acme--example-repo-pr-12-brief.md")
    expect(lensRelativePath("Acme", "Widget")).toBe("20-Projects/acme/widget/review-lens.md")
    expect(harvestJsonName("Acme", "Widget", 3)).toBe("acme/widget-3.json")
    expect(briefStateName("Acme", "Widget", 3, "since-abc1234.diff")).toBe("acme/widget-3-since-abc1234.diff")
  })
})
