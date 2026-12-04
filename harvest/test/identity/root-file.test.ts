import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "bun:test"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect, Layer } from "effect"
import { layoutOnDisk } from "../../src/identity/disk.ts"
import { IdentityListsLive, IdentityListsService } from "../../src/identity/lists.ts"
import { VaultLogger } from "../../src/log/vault-logger.ts"

describe("layout on disk", () => {
  test("a symlinked root package.json is not a workspace signal", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-layout-link-"))
    const repo = join(root, "repo")
    const outside = join(root, "package.json")
    writeFileSync(outside, `${JSON.stringify({ workspaces: ["apps/*"] })}\n`)
    mkdirSync(repo)
    symlinkSync(outside, join(repo, "package.json"))
    try {
      const quiet = Layer.succeed(VaultLogger, { log: () => Effect.void })
      const lists = await Effect.runPromise(Effect.gen(function* () {
        return yield* IdentityListsService
      }).pipe(Effect.provide(IdentityListsLive), Effect.provide(Layer.mergeAll(nodeServices, quiet))))
      const layout = await Effect.runPromise(layoutOnDisk(repo, lists).pipe(Effect.provide(nodeServices)))
      expect(layout.monorepo).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
