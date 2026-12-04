import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "bun:test"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect, Layer } from "effect"
import { CLONE_IDLE_MS } from "../../src/code/constants.ts"
import { sweepClones } from "../../src/code/sweep-clones.ts"
import { VaultLogger } from "../../src/log/vault-logger.ts"

describe("clone sweep", () => {
  test("a symlinked owner dir pointing outside the cache survives the sweep untouched", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-sweep-"))
    const cache = join(root, "code")
    const outside = join(root, "outside")
    const kept = join(outside, "example-repo.git")
    const old = new Date(Date.now() - CLONE_IDLE_MS - 60_000)
    mkdirSync(kept, { recursive: true })
    writeFileSync(join(kept, "MARKER"), "stay\n")
    writeFileSync(join(outside, "example-repo.last-fetch"), "")
    utimesSync(join(outside, "example-repo.last-fetch"), old, old)
    mkdirSync(cache)
    symlinkSync(outside, join(cache, "linked-owner"))
    const owner = join(cache, "real-org")
    const idle = join(owner, "old.git")
    mkdirSync(idle, { recursive: true })
    writeFileSync(join(owner, "old.last-fetch"), "")
    utimesSync(join(owner, "old.last-fetch"), old, old)
    const logger = Layer.succeed(VaultLogger, { log: () => Effect.void })
    try {
      await Effect.runPromise(sweepClones(cache, Date.now()).pipe(Effect.provide(Layer.mergeAll(nodeServices, logger))))
      expect(readFileSync(join(kept, "MARKER"), "utf8")).toBe("stay\n")
      expect(existsSync(join(outside, "example-repo.last-fetch"))).toBe(true)
      expect(lstatSync(join(cache, "linked-owner")).isSymbolicLink()).toBe(true)
      expect(existsSync(idle)).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("an owner directory named .git cannot wipe that owner", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-sweep-dotgit-"))
    const cache = join(root, "code")
    const owner = join(cache, "acme")
    const old = new Date(Date.now() - CLONE_IDLE_MS - 60_000)
    mkdirSync(join(owner, ".git"), { recursive: true })
    writeFileSync(join(owner, "KEEP"), "stay\n")
    writeFileSync(join(owner, ".last-fetch"), "")
    utimesSync(join(owner, ".last-fetch"), old, old)
    const real = join(cache, "example-org", "old.git")
    mkdirSync(real, { recursive: true })
    writeFileSync(join(cache, "example-org", "old.last-fetch"), "")
    utimesSync(join(cache, "example-org", "old.last-fetch"), old, old)
    const logger = Layer.succeed(VaultLogger, { log: () => Effect.void })
    try {
      await Effect.runPromise(sweepClones(cache, Date.now()).pipe(Effect.provide(Layer.mergeAll(nodeServices, logger))))
      expect(readFileSync(join(owner, "KEEP"), "utf8")).toBe("stay\n")
      expect(existsSync(join(owner, ".git"))).toBe(true)
      expect(existsSync(real)).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
