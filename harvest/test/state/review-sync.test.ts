import { describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect } from "effect"
import { clearLensState } from "../../src/state/clear-lens.ts"
import { readReviewSync, writeReviewSync } from "../../src/state/review-sync.ts"

/**
 * Reads the review-sync file through the real filesystem.
 */
function read(state: string) {
  return Effect.runPromise(readReviewSync(state).pipe(Effect.provide(nodeServices)))
}

describe("review-sync layout", () => {
  test("a missing layout drops the cursor, keeps login, and a rewrite stores layout 2", async () => {
    const state = mkdtempSync(join(tmpdir(), "review-sync-"))
    try {
      writeFileSync(join(state, "review-sync.json"), '{"lastSyncedAt":"2026-01-01T00:00:00Z","login":"ada","retry":{"acme/shop#1":2},"hashes":{"acme/shop#1":"abc"}}\n')
      mkdirSync(join(state, "lens", "acme"), { recursive: true })
      writeFileSync(join(state, "lens", "pending.txt"), "acme/shop#1\n")
      writeFileSync(join(state, "lens", "attempts.json"), "{}\n")
      writeFileSync(join(state, "lens", "old-1.in.json"), "{}\n")
      writeFileSync(join(state, "lens", "acme", "shop-1.out.json"), "{}\n")
      const loaded = await read(state)
      expect(loaded.resetLens).toBe(true)
      expect(loaded.sync.login).toBe("ada")
      expect(loaded.sync.lastSyncedAt).toBeUndefined()
      expect(loaded.sync.retry.size).toBe(0)
      expect(loaded.sync.hashes.size).toBe(0)
      await Effect.runPromise(clearLensState(state).pipe(Effect.provide(nodeServices)))
      expect(existsSync(join(state, "lens", "pending.txt"))).toBe(false)
      expect(existsSync(join(state, "lens", "attempts.json"))).toBe(false)
      expect(existsSync(join(state, "lens", "old-1.in.json"))).toBe(false)
      expect(existsSync(join(state, "lens", "acme", "shop-1.out.json"))).toBe(false)
      await Effect.runPromise(writeReviewSync(state, loaded.sync).pipe(Effect.provide(nodeServices)))
      const again = await read(state)
      expect(again.resetLens).toBe(false)
      expect(again.sync.login).toBe("ada")
      expect(again.sync.lastSyncedAt).toBe("")
    } finally {
      rmSync(state, { recursive: true, force: true })
    }
  })

  test("layout 2 keeps the cursor and a non-object does not ask for a lens clear", async () => {
    const state = mkdtempSync(join(tmpdir(), "review-sync-"))
    try {
      writeFileSync(join(state, "review-sync.json"), '{"layout":2,"lastSyncedAt":"2026-02-01T00:00:00Z","login":"ada","retry":{},"hashes":{}}\n')
      const current = await read(state)
      expect(current.resetLens).toBe(false)
      expect(current.sync.lastSyncedAt).toBe("2026-02-01T00:00:00Z")
      writeFileSync(join(state, "review-sync.json"), "[]\n")
      const array = await read(state)
      expect(array.resetLens).toBe(false)
      expect(array.sync.login).toBeUndefined()
    } finally {
      rmSync(state, { recursive: true, force: true })
    }
  })
})
