import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "bun:test"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect } from "effect"
import { DOC_WALK_CAP } from "../../src/code/constants.ts"
import { scopeDocs } from "../../src/code/scope-docs.ts"

describe("scope docs", () => {
  test("a symlinked docs or adr directory is not walked", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-docs-link-"))
    const outside = join(root, "outside")
    const scope = join(root, "repo")
    mkdirSync(join(outside, "docs"), { recursive: true })
    mkdirSync(join(outside, "adr"), { recursive: true })
    writeFileSync(join(outside, "docs", "SECRET.md"), "secret\n")
    writeFileSync(join(outside, "adr", "SECRET.md"), "secret\n")
    mkdirSync(scope)
    symlinkSync(join(outside, "docs"), join(scope, "docs"))
    symlinkSync(join(outside, "adr"), join(scope, "adr"))
    try {
      const docs = await Effect.runPromise(scopeDocs(scope, "").pipe(Effect.provide(nodeServices)))
      expect(docs.some((file) => file.includes("SECRET"))).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("changelogs are never listed, at any depth or case", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-docs-changelog-"))
    const scope = join(root, "packages", "web")
    mkdirSync(join(scope, "docs"), { recursive: true })
    mkdirSync(join(root, "docs"), { recursive: true })
    for (const name of ["README.md", "CHANGELOG.md", "changelog-2024.md", "GUIDE.md"]) writeFileSync(join(scope, name), "x\n")
    for (const name of ["Changelog.md", "setup.md"]) writeFileSync(join(scope, "docs", name), "x\n")
    for (const name of ["README.md", "CHANGELOG.md"]) writeFileSync(join(root, name), "x\n")
    writeFileSync(join(root, "docs", "CHANGELOG-v2.md"), "x\n")
    try {
      const run = (dir: string) => Effect.runPromise(scopeDocs(root, dir).pipe(Effect.provide(nodeServices)))
      expect(await run("packages/web")).toEqual(["packages/web/README.md", "packages/web/GUIDE.md", "packages/web/docs/setup.md"])
      expect(await run("")).toEqual(["README.md"])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("docs and adr share one walk budget", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-docs-cap-"))
    const docs = join(root, "docs")
    const adr = join(root, "adr")
    mkdirSync(docs)
    mkdirSync(adr)
    for (let index = 0; index < DOC_WALK_CAP; index += 1) writeFileSync(join(docs, `n${index}.txt`), "")
    writeFileSync(join(adr, "NOTE.md"), "note\n")
    try {
      const found = await Effect.runPromise(scopeDocs(root, "").pipe(Effect.provide(nodeServices)))
      expect(found.includes("adr/NOTE.md")).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
