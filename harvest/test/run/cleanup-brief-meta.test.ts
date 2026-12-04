import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "bun:test"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect, FileSystem } from "effect"
import { BRIEF_DIFF_MS } from "../../src/constants.ts"
import { cleanupBriefMeta } from "../../src/run/cleanup-brief-meta.ts"
import { overlayFs } from "../helpers/overlay-fs.ts"

describe("brief meta cleanup", () => {
  test("a meta file that disappears during cleanup is ignored", async () => {
    const root = mkdtempSync(join(tmpdir(), "brief-meta-"))
    const state = join(root, "state")
    const owner = join(state, "briefs", "acme")
    const stated = join(owner, "acme-1.meta.json")
    const removed = join(owner, "acme-2.meta.json")
    mkdirSync(owner, { recursive: true })
    writeFileSync(stated, "{}\n")
    writeFileSync(removed, "{}\n")
    const old = new Date(Date.now() - BRIEF_DIFF_MS - 60_000)
    utimesSync(stated, old, old)
    utimesSync(removed, old, old)
    const effect = Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const patched = overlayFs(fs, {
        stat: (file) => {
          if (file === stated) rmSync(stated, { force: true })
          return fs.stat(file)
        },
        remove: (file, options) => {
          if (file === removed) rmSync(removed, { force: true })
          return fs.remove(file, options)
        },
      })
      return yield* cleanupBriefMeta(state, Date.now()).pipe(Effect.provideService(FileSystem.FileSystem, patched))
    }).pipe(Effect.provide(nodeServices), Effect.match({
      onFailure: (error) => error.message,
      onSuccess: () => "ok",
    }))
    try {
      expect(await Effect.runPromise(effect)).toBe("ok")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
