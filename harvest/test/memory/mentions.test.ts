import { describe, expect, test } from "bun:test"
import { chooseDecisions, selectMentions, type DatedNote, type MentionTarget } from "../../src/memory/project-note-select.ts"

const TARGET: MentionTarget = { projectKey: "acme/shop", repoName: "Shop", scopes: ["apps/web"] }

/**
 * A vault note with the given body.
 */
function note(path: string, text: string, date: string): DatedNote {
  return { path, text, date, scopes: [] }
}

describe("project mentions", () => {
  test("a project key or scope outranks a bare repo, and another owner suppresses the bare name", () => {
    const notes = [
      note("30-Decisions/bare.md", "the shop app", "2026-06-01"),
      note("30-Decisions/other.md", "shop and globex/shop", "2026-07-01"),
      note("30-Decisions/key.md", "see Acme/Shop", "2020-01-01"),
      note("40-Atoms/scope.md", "keep apps/web", "2019-01-01"),
      note("30-Decisions/nested.md", "see foo/globex/shop later", "2026-08-01"),
      note("30-Decisions/nested-shop.md", "shop in foo/globex/shop", "2026-08-02"),
    ]
    const picked = selectMentions(notes, TARGET, "decision", 10)
    expect(picked.map((item) => item.path)).toEqual([
      "30-Decisions/key.md",
      "40-Atoms/scope.md",
      "30-Decisions/nested-shop.md",
      "30-Decisions/bare.md",
    ])
    const local = note("20-Projects/acme/shop/decisions/local.md", "unrelated", "2018-01-01")
    const decisions = chooseDecisions([local], notes, TARGET, 2)
    expect(decisions.map((item) => item.path)).toEqual([
      "30-Decisions/key.md",
      "40-Atoms/scope.md",
    ])
  })
})
