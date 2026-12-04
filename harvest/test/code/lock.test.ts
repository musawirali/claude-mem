import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "bun:test"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect, FileSystem, Layer } from "effect"
import { CODE_LOCK_HELD, LOCK_PID_GRACE_MS, LOCK_STALE_MS } from "../../src/code/constants.ts"
import { withCodeLock } from "../../src/code/lock.ts"
import { pidAlive } from "../../src/code/pid-alive.ts"
import { overlayFs } from "../helpers/overlay-fs.ts"
import { VaultLogger } from "../../src/log/vault-logger.ts"

/**
 * Runs a lock effect with a logger that records lines.
 */
function run<A>(effect: Effect.Effect<A, { readonly message: string }, FileSystem.FileSystem | VaultLogger>, lines: string[]): Promise<A> {
  const logger = Layer.succeed(VaultLogger, { log: (message) => Effect.sync(() => { lines.push(message) }) })
  return Effect.runPromise(effect.pipe(Effect.provide(Layer.mergeAll(nodeServices, logger))))
}

describe("code lock", () => {
  test("acquires, refuses a live lock, steals a dead pid and a stale lock, and will not release someone else's", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-lock-"))
    const lines: string[] = []
    const dir = join(root, "repo.lock")
    try {
      const held = await run(withCodeLock(dir, Effect.gen(function* () {
        const nested = yield* withCodeLock(dir, Effect.void, 1, 0).pipe(Effect.match({
          onFailure: (error) => error.message,
          onSuccess: () => "acquired",
        }))
        return nested
      }), 1, 0), lines)
      expect(held).toBe(CODE_LOCK_HELD)
      expect(existsSync(dir)).toBe(false)

      mkdirSync(dir)
      writeFileSync(join(dir, "pid"), "2147483646\n")
      await run(withCodeLock(dir, Effect.void, 1, 0), lines)
      expect(existsSync(dir)).toBe(false)
      expect(lines.some((line) => line.startsWith("code lock stole"))).toBe(true)

      mkdirSync(dir)
      writeFileSync(join(dir, "pid"), `${process.pid}\n`)
      const old = new Date(Date.now() - LOCK_STALE_MS - 60_000)
      utimesSync(dir, old, old)
      await run(withCodeLock(dir, Effect.void, 1, 0), lines)
      expect(existsSync(dir)).toBe(false)

      const refused = await run(withCodeLock(dir, Effect.sync(() => {
        writeFileSync(join(dir, "pid"), "1\n")
      }), 1, 0), lines)
      expect(refused).toBeUndefined()
      expect(existsSync(dir)).toBe(true)
      expect(lines.some((line) => line.includes("ERROR lock refusing to release"))).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("a missing or empty pid file is stolen only after the grace period", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-lock-grace-"))
    const lines: string[] = []
    const dir = join(root, "repo.lock")
    const attempt = withCodeLock(dir, Effect.void, 1, 0).pipe(Effect.match({
      onFailure: (error) => error.message,
      onSuccess: () => "acquired",
    }))
    try {
      mkdirSync(dir)
      const missing = await run(attempt, lines)
      expect(missing).toBe(CODE_LOCK_HELD)
      expect(existsSync(dir)).toBe(true)
      writeFileSync(join(dir, "pid"), "\n")
      const empty = await run(attempt, lines)
      expect(empty).toBe(CODE_LOCK_HELD)
      expect(existsSync(dir)).toBe(true)
      rmSync(join(dir, "pid"))
      const aged = new Date(Date.now() - LOCK_PID_GRACE_MS - 1_000)
      utimesSync(dir, aged, aged)
      const stolen = await run(attempt, lines)
      expect(stolen).toBe("acquired")
      expect(existsSync(dir)).toBe(false)
      expect(lines.some((line) => line.startsWith("code lock stole"))).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("a pid that changes while it is written leaves the lock directory in place", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-lock-pid-"))
    const dir = join(root, "repo.lock")
    const lines: string[] = []
    const attempt = Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const swapped = overlayFs(fs, {
        readFileString: (file, encoding) => file.endsWith("/pid") ? Effect.succeed("999999\n") : fs.readFileString(file, encoding),
      })
      return yield* withCodeLock(dir, Effect.void, 1, 0).pipe(Effect.provideService(FileSystem.FileSystem, swapped))
    }).pipe(Effect.match({ onFailure: (error) => error.message, onSuccess: () => "acquired" }))
    try {
      const held = await run(attempt, lines)
      expect(held).toBe(CODE_LOCK_HELD)
      expect(existsSync(dir)).toBe(true)
      expect(readFileSync(join(dir, "pid"), "utf8").trim()).toBe(String(process.pid))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("release removes the pid file and then the directory without recursion", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-lock-rmdir-"))
    const dir = join(root, "repo.lock")
    const lines: string[] = []
    try {
      await run(withCodeLock(dir, Effect.sync(() => {
        writeFileSync(join(dir, "extra"), "x\n")
      }), 1, 0), lines)
      expect(existsSync(join(dir, "pid"))).toBe(false)
      expect(existsSync(dir)).toBe(true)
      expect(lines.some((line) => line.includes("ERROR lock rmdir"))).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("pidAlive is true when kill is denied and false when the process is gone", () => {
    const original = process.kill.bind(process)
    const fail = (code: string) => (pid: number, signal?: NodeJS.Signals | number): true => {
      void pid
      void signal
      throw Object.assign(new Error(code), { code })
    }
    try {
      process.kill = fail("EPERM")
      expect(pidAlive(1)).toBe(true)
      process.kill = fail("ESRCH")
      expect(pidAlive(1)).toBe(false)
    } finally {
      process.kill = original
    }
  })
})
