import path from "node:path"
import { rmdir } from "node:fs/promises"
import { randomUUID } from "node:crypto"
import { Duration, Effect, FileSystem, Option } from "effect"
import { VaultLogger } from "../log/vault-logger.ts"
import { CODE_LOCK_HELD, LOCK_PID_GRACE_MS, LOCK_POLL_MS, LOCK_STALE_MS } from "./constants.ts"
import { codeFailure, type CodeError } from "./code-error.ts"
import { pidAlive } from "./pid-alive.ts"

/**
 * Runs `use` while holding `lockDir`. The lock is released on success and on failure.
 * `attempts` of 1 does not wait. A dead owner, or a lock older than two hours, is stolen.
 */
export function withCodeLock<A, E, R>(
  lockDir: string,
  use: Effect.Effect<A, E, R>,
  attempts: number,
  waitMs = LOCK_POLL_MS,
): Effect.Effect<A, E | CodeError, R | FileSystem.FileSystem | VaultLogger> {
  return Effect.gen(function* () {
    yield* acquireLock(lockDir, attempts, waitMs)
    return yield* use.pipe(Effect.ensuring(releaseLock(lockDir)))
  })
}

/**
 * Creates the lock directory and records this process, stealing a dead or stale lock.
 */
function acquireLock(
  dir: string,
  attempts: number,
  waitMs: number,
): Effect.Effect<void, CodeError, FileSystem.FileSystem | VaultLogger> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    yield* fs.makeDirectory(path.dirname(dir), { recursive: true }).pipe(Effect.mapError((error) => codeFailure(error.message)))
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (yield* tryAcquire(dir)) return
      if (attempt + 1 < attempts && waitMs > 0) yield* Effect.sleep(Duration.millis(waitMs))
    }
    return yield* codeFailure(CODE_LOCK_HELD)
  })
}

/**
 * One attempt: create the directory, or steal and try once more.
 */
function tryAcquire(dir: string): Effect.Effect<boolean, CodeError, FileSystem.FileSystem | VaultLogger> {
  return Effect.gen(function* () {
    if (yield* mkdirLock(dir)) return yield* writePid(dir)
    if (!(yield* stealLock(dir))) return false
    if (!(yield* mkdirLock(dir))) return false
    return yield* writePid(dir)
  })
}

/**
 * True when this process created the lock directory.
 */
function mkdirLock(dir: string): Effect.Effect<boolean, never, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    return yield* fs.makeDirectory(dir).pipe(Effect.match({ onFailure: () => false, onSuccess: () => true }))
  })
}

/**
 * Writes this pid and checks the file still names us.
 */
function writePid(dir: string): Effect.Effect<boolean, CodeError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const pid = `${process.pid}\n`
    const file = path.join(dir, "pid")
    yield* fs.writeFileString(file, pid).pipe(Effect.mapError((error) => codeFailure(error.message)))
    const got = yield* fs.readFileString(file).pipe(Effect.match({ onFailure: () => "", onSuccess: (text) => text }))
    return got === pid
  })
}

/**
 * Renames a dead or stale lock aside and deletes it. A live fresh lock stays.
 */
function stealLock(dir: string): Effect.Effect<boolean, never, FileSystem.FileSystem | VaultLogger> {
  return Effect.gen(function* () {
    if (!(yield* ownerDead(dir)) && !(yield* lockOld(dir))) return false
    const dest = `${dir}.stolen.${process.pid}.${randomUUID()}`
    const fs = yield* FileSystem.FileSystem
    const moved = yield* fs.rename(dir, dest).pipe(Effect.match({ onFailure: () => false, onSuccess: () => true }))
    if (!moved) return false
    yield* fs.remove(dest, { recursive: true }).pipe(Effect.ignore)
    const logger = yield* VaultLogger
    yield* logger.log(`code lock stole ${path.basename(dir)}`)
    return true
  })
}

/**
 * True when the owner pid is dead. A missing or empty pid file counts only after the grace period.
 */
function ownerDead(dir: string): Effect.Effect<boolean, never, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const text = yield* fs.readFileString(path.join(dir, "pid")).pipe(Effect.match({ onFailure: () => "", onSuccess: (value) => value }))
    const trimmed = text.trim()
    if (trimmed.length === 0) return yield* dirOlderThan(dir, LOCK_PID_GRACE_MS)
    if (!/^[0-9]+$/u.test(trimmed)) return true
    return !pidAlive(Number(trimmed))
  })
}

/**
 * True when the lock directory is older than two hours.
 */
function lockOld(dir: string): Effect.Effect<boolean, never, FileSystem.FileSystem> {
  return dirOlderThan(dir, LOCK_STALE_MS)
}

/**
 * True when the lock directory's mtime is older than `ageMs`.
 */
function dirOlderThan(dir: string, ageMs: number): Effect.Effect<boolean, never, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const info = yield* fs.stat(dir).pipe(Effect.match({ onFailure: () => undefined, onSuccess: (value) => value }))
    if (info === undefined) return false
    return Option.match(info.mtime, {
      onNone: () => false,
      onSome: (mtime) => Date.now() - mtime.getTime() > ageMs,
    })
  })
}

/**
 * Removes the lock only when the pid file is still this process.
 */
function releaseLock(dir: string): Effect.Effect<void, never, FileSystem.FileSystem | VaultLogger> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const exists = yield* fs.exists(dir).pipe(Effect.match({ onFailure: () => false, onSuccess: (value) => value }))
    if (!exists) return
    const text = yield* fs.readFileString(path.join(dir, "pid")).pipe(Effect.match({ onFailure: () => "", onSuccess: (value) => value }))
    if (text.trim() !== String(process.pid)) return yield* refuseRelease(dir, text.trim())
    const removedPid = yield* fs.remove(path.join(dir, "pid")).pipe(Effect.match({ onFailure: () => false, onSuccess: () => true }))
    if (!removedPid) return yield* logRelease(dir)
    if (!(yield* removeEmpty(dir))) yield* logRelease(dir)
  })
}

/**
 * `rmdir` of the lock directory. A directory that still has entries stays.
 */
function removeEmpty(dir: string): Effect.Effect<boolean, never> {
  return Effect.tryPromise({
    try: () => rmdir(dir),
    catch: () => new Error("rmdir"),
  }).pipe(Effect.match({ onFailure: () => false, onSuccess: () => true }))
}

/**
 * Logs a release that would drop someone else's lock.
 */
function refuseRelease(dir: string, owner: string): Effect.Effect<void, never, VaultLogger> {
  return Effect.gen(function* () {
    const logger = yield* VaultLogger
    const who = owner.length > 0 ? owner : "missing"
    yield* logger.log(`ERROR lock refusing to release ${path.basename(dir)} (owner ${who})`)
  })
}

/**
 * Logs a directory that stayed behind after the pid file was removed.
 */
function logRelease(dir: string): Effect.Effect<void, never, VaultLogger> {
  return Effect.gen(function* () {
    const logger = yield* VaultLogger
    yield* logger.log(`ERROR lock rmdir ${path.basename(dir)} failed`)
  })
}
