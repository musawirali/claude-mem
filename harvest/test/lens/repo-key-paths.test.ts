import path from "node:path"
import { describe, expect, test } from "bun:test"
import { renderLens } from "../../src/lens/apply/render.ts"
import { batchInFile, briefFile, harvestFile, lensJsonFile, lensMdFile } from "../../src/lens/paths.ts"
import { emptyLens } from "../../src/lens/model/lens-document.ts"
import { noteRelativePath } from "../../src/vault/note-path.ts"
import { TODAY } from "./support/run.ts"

const OWNER = "Example-Org"
const REPO = "Example-Repo"

describe("repo key paths", () => {
  test("Example-Repo lands under its owner and its note links use the flat key", () => {
    const project = "example-org/example-repo"
    expect(harvestFile("/state", project, 12)).toBe(path.resolve("/state/harvest/example-org/example-repo-12.json"))
    expect(briefFile("/vault", project, 12)).toBe(
      path.resolve("/vault/20-Projects/example-org/example-repo/reviews/example-org--example-repo-pr-12-brief.md"),
    )
    expect(lensJsonFile("/vault", project)).toBe(path.resolve("/vault/20-Projects/example-org/example-repo/review-lens.json"))
    expect(lensMdFile("/vault", project)).toBe(path.resolve("/vault/20-Projects/example-org/example-repo/review-lens.md"))
    expect(batchInFile("/state", project, 1)).toBe(path.resolve("/state/lens/example-org/example-repo-1.in.json"))
    const note = noteRelativePath(OWNER, REPO, 12)
    const page = renderLens({
      ...emptyLens(project, TODAY),
      decisions: [{ id: "d-1", statement: "Keep it.", date: TODAY, pr: 12, scopes: [] }],
    }, undefined, TODAY)
    expect(note).toBe("20-Projects/example-org/example-repo/reviews/example-org--example-repo-pr-12.md")
    expect(page).toContain("# Review lens — example-org/example-repo")
    expect(page).toContain(`[[${path.basename(note, ".md")}]]`)
  })
})
