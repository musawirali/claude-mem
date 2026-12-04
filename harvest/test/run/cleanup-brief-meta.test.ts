import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs"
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
        lstat: (file) => {
          if (file === stated) rmSync(stated, { force: true })
          return fs.lstat(file)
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

  test("a symlinked owner directory cannot delete meta files outside state", async () => {
    const root = mkdtempSync(join(tmpdir(), "brief-meta-link-"))
    const state = join(root, "state")
    const outside = join(root, "outside")
    const linked = join(outside, "shop-1.meta.json")
    const secret = join(outside, "secret.meta.json")
    const realOwner = join(state, "briefs", "ok")
    const realMeta = join(realOwner, "shop-2.meta.json")
    const linkedMeta = join(realOwner, "shop-9.meta.json")
    const old = new Date(Date.now() - BRIEF_DIFF_MS - 60_000)
    mkdirSync(join(state, "briefs"), { recursive: true })
    mkdirSync(outside, { recursive: true })
    mkdirSync(realOwner, { recursive: true })
    writeFileSync(linked, "{}\n")
    writeFileSync(secret, "keep\n")
    writeFileSync(realMeta, "{}\n")
    utimesSync(linked, old, old)
    utimesSync(secret, old, old)
    utimesSync(realMeta, old, old)
    symlinkSync(outside, join(state, "briefs", "acme"))
    symlinkSync(secret, linkedMeta)
    try {
      await Effect.runPromise(cleanupBriefMeta(state, Date.now()).pipe(Effect.provide(nodeServices)))
      expect(readFileSync(linked, "utf8")).toBe("{}\n")
      expect(readFileSync(secret, "utf8")).toBe("keep\n")
      expect(existsSync(linkedMeta)).toBe(true)
      expect(existsSync(realMeta)).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
