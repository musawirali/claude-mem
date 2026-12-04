import path from "node:path"
import { describe, expect, test } from "bun:test"
import { renderLens } from "../../src/lens/apply/render.ts"
import { batchInFile, briefFile, harvestFile, lensJsonFile, lensMdFile } from "../../src/lens/paths.ts"
import { emptyLens } from "../../src/lens/model/lens-document.ts"
import { noteRelativePath } from "../../src/vault/note-path.ts"
import { TODAY } from "./support/run.ts"

const REPO = "Example-Repo"

describe("repo key paths", () => {
  test("Example-Repo lands in example-repo and its note links resolve", () => {
    expect(harvestFile("/state", REPO, 12)).toBe(path.resolve("/state/harvest/example-repo-12.json"))
    expect(briefFile("/vault", REPO, 12)).toBe(
      path.resolve("/vault/20-Projects/example-repo/reviews/example-repo-pr-12-brief.md"),
    )
    expect(lensJsonFile("/vault", REPO)).toBe(path.resolve("/vault/20-Projects/example-repo/review-lens.json"))
    expect(lensMdFile("/vault", REPO)).toBe(path.resolve("/vault/20-Projects/example-repo/review-lens.md"))
    expect(batchInFile("/state", REPO, 1)).toBe(path.resolve("/state/lens/example-repo-1.in.json"))
    const note = noteRelativePath(REPO, 12)
    const page = renderLens({
      ...emptyLens(REPO, TODAY),
      decisions: [{ id: "d-1", statement: "Keep it.", date: TODAY, pr: 12, scopes: [] }],
    }, undefined, TODAY)
    expect(note).toBe("20-Projects/example-repo/reviews/example-repo-pr-12.md")
    expect(page).toContain("# Review lens — Example-Repo")
    expect(page).toContain(`[[${path.basename(note, ".md")}]]`)
  })
})
