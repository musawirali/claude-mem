import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "bun:test"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect, Layer } from "effect"
import { buildCodeBlock } from "../../src/code/code-block.ts"
import { codeLayout } from "../../src/code/code-layout.ts"
import { syncCode } from "../../src/code/sync-code.ts"
import type { RepoLayout } from "../../src/identity/layout.ts"
import { VaultLogger } from "../../src/log/vault-logger.ts"
import { fixedLists, offlineCode } from "../helpers/code-layers.ts"

const TREE = join(import.meta.dir, "../../../test/fixtures/project-identity/tree")

describe("code scopes", () => {
  test("scopes and docs for the identity fixture", async () => {
    const block = await Effect.runPromise(buildCodeBlock(TREE, "0123456789abcdef0123456789abcdef01234567", "example-repo", [
      "apps/web/src/index.ts",
      "apps/web/cdk/stack.ts",
      "libs/util/util.go",
      "tools/run.sh",
      "README.md",
    ], null).pipe(Effect.provide(Layer.mergeAll(nodeServices, fixedLists))))
    expect(block.monorepo).toBe(true)
    expect(block.scopes.map((scope) => scope.path)).toEqual(["", "apps/web", "libs/util"])
    expect(block.scopes.map((scope) => scope.files)).toEqual([2, 2, 1])
    expect(block.scopes.map((scope) => scope.name)).toEqual(["example-repo", "web", "util"])
    expect(block.scopes[0]?.docs).toContain("README.md")
    expect(block.repoDocs[0]).toBe("README.md")
  })

  test("a deleted file takes its scope from the map, and a missing folder has no docs", async () => {
    const map: RepoLayout = { monorepo: true, manifestDirs: new Set(["apps/missing", "apps/web"]) }
    const block = await Effect.runPromise(buildCodeBlock(TREE, "0123456789abcdef0123456789abcdef01234567", "example-repo", [
      "apps/missing/src/a.ts",
      "apps/web/src/index.ts",
    ], map).pipe(Effect.provide(Layer.mergeAll(nodeServices, fixedLists))))
    const missing = block.scopes.find((scope) => scope.path === "apps/missing")
    expect(missing?.name).toBe("missing")
    expect(missing?.docs).toEqual([])
    expect(missing?.files).toBe(1)
  })

  test("memory scopes drop repo level and use the map when code is null", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-scopes-"))
    const state = join(root, "state")
    const layout = codeLayout(state, "example-org", "example-repo")
    if (layout === null) throw new Error("layout")
    mkdirSync(layout.ownerDir, { recursive: true })
    writeFileSync(layout.scopeFile, `${JSON.stringify({
      sha: "0123456789abcdef0123456789abcdef01234567",
      branch: "main",
      builtAt: new Date().toISOString(),
      monorepo: true,
      manifestDirs: ["apps/web"],
    })}\n`)
    const logger = Layer.succeed(VaultLogger, { log: () => Effect.void })
    try {
      const result = await Effect.runPromise(syncCode({
        stateDir: state,
        owner: "example-org",
        repo: "example-repo",
        number: 1,
        headSha: "short",
        files: ["README.md", "apps/web/src/a.ts", "apps/web/src/b.ts"],
        idleDays: 7,
        maxWorktrees: 3,
      }).pipe(Effect.provide(Layer.mergeAll(nodeServices, logger, offlineCode))))
      expect(result.code).toBeNull()
      expect(result.memoryScopes).toEqual(["apps/web"])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("an unreadable folder elsewhere and a symlinked manifest do not null the code block", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-ancestors-"))
    const secret = join(root, "secret")
    const linked = join(root, "apps/link")
    mkdirSync(join(root, "apps/web/src"), { recursive: true })
    mkdirSync(join(linked, "src"), { recursive: true })
    mkdirSync(secret)
    writeFileSync(join(root, "pnpm-workspace.yaml"), "packages:\n  - apps/*\n")
    writeFileSync(join(root, "apps/web/package.json"), `${JSON.stringify({ name: "web" })}\n`)
    writeFileSync(join(root, "apps/web/src/a.ts"), "export {}\n")
    writeFileSync(join(root, "apps/link/src/b.ts"), "export {}\n")
    writeFileSync(join(root, "linked-package.json"), `${JSON.stringify({ name: "link" })}\n`)
    symlinkSync(join(root, "linked-package.json"), join(linked, "package.json"))
    writeFileSync(join(secret, "note.txt"), "x\n")
    chmodSync(secret, 0)
    const sha = "0123456789abcdef0123456789abcdef01234567"
    try {
      const block = await Effect.runPromise(buildCodeBlock(root, sha, "example-repo", [
        "apps/web/src/a.ts",
        "apps/link/src/b.ts",
      ], null).pipe(Effect.provide(Layer.mergeAll(nodeServices, fixedLists)), Effect.match({
        onFailure: (error) => error.message,
        onSuccess: (value) => value,
      })))
      if (typeof block === "string") throw new Error(block)
      expect(block.monorepo).toBe(true)
      expect(block.scopes.map((scope) => scope.path)).toEqual(["", "apps/web"])
    } finally {
      chmodSync(secret, 0o755)
      rmSync(root, { recursive: true, force: true })
    }
  })
})
