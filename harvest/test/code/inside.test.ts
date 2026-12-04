import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "bun:test"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect } from "effect"
import { assertInside } from "../../src/code/assert-inside.ts"
import { GIT_PATH_REFUSED } from "../../src/code/constants.ts"
import { isInsideCache } from "../../src/code/inside-cache.ts"

describe("cache path checks", () => {
  test("a symlink whose target is outside the cache is refused, dangling or not", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-inside-"))
    const cache = join(root, "code")
    const outside = join(root, "outside")
    mkdirSync(cache, { recursive: true })
    mkdirSync(outside, { recursive: true })
    mkdirSync(join(cache, "inner"))
    symlinkSync(outside, join(cache, "linked"))
    symlinkSync(join(outside, "missing"), join(cache, "dangling"))
    symlinkSync(join(cache, "inner"), join(cache, "inside"))
    const check = (target: string) => Effect.runPromise(assertInside(cache, [target]).pipe(
      Effect.provide(nodeServices),
      Effect.match({ onFailure: (error) => error.message, onSuccess: () => "ok" }),
    ))
    try {
      expect(await check(join(cache, "linked"))).toBe(GIT_PATH_REFUSED)
      expect(await check(join(cache, "dangling"))).toBe(GIT_PATH_REFUSED)
      expect(await check(join(cache, "inside"))).toBe("ok")
      expect(await check(join(cache, "inner", "new.git"))).toBe("ok")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("a chain of dangling symlinks is refused", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-dangling-chain-"))
    const cache = join(root, "code")
    const outside = join(root, "outside")
    mkdirSync(cache, { recursive: true })
    mkdirSync(outside, { recursive: true })
    symlinkSync(join(outside, "missing"), join(cache, "link2"))
    symlinkSync("./link2", join(cache, "link1"))
    const check = Effect.runPromise(assertInside(cache, [join(cache, "link1")]).pipe(
      Effect.provide(nodeServices),
      Effect.match({ onFailure: (error) => error.message, onSuccess: () => "ok" }),
    ))
    try {
      expect(await check).toBe(GIT_PATH_REFUSED)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("isInsideCache requires an absolute candidate", () => {
    const root = "/tmp/code-cache"
    expect(isInsideCache(root, "repo.git")).toBe(false)
    expect(isInsideCache(root, `${root}/repo.git`)).toBe(true)
    expect(isInsideCache(root, "/tmp/code-cache-evil/repo.git")).toBe(false)
  })
})
