import path from "node:path"
import { Effect, FileSystem } from "effect"
import { namesOrNone } from "../fs/names-or-none.ts"
import { VaultLogger } from "../log/vault-logger.ts"
import { codeFailure, type CodeError } from "./code-error.ts"
import { cloneArgs } from "./git-args.ts"
import type { GitLimits } from "./git-refusal.ts"
import { pidAlive } from "./pid-alive.ts"
import { runGit, type GitRun } from "./spawn-git.ts"

/**
 * Clones a blobless bare repo into `<repo>.git.tmp-<pid>`, then renames it.
 * A leftover temp directory whose pid is dead is removed first.
 */
export function ensureClone(
  bare: string,
  url: string,
  limits: GitLimits,
  launch?: GitRun,
): Effect.Effect<void, CodeError, FileSystem.FileSystem | VaultLogger> {
  return Effect.gen(function* () {
    if (yield* hasHead(bare)) return
    yield* removeDeadTemps(path.dirname(bare), path.basename(bare))
    const tmp = `${bare}.tmp-${process.pid}`
    const failed = yield* cloneInto(tmp, url, limits, launch)
    if (failed !== undefined) return yield* failed
    yield* removeHeadless(bare)
    const fs = yield* FileSystem.FileSystem
    yield* fs.rename(tmp, bare).pipe(Effect.mapError((error) => codeFailure(error.message)))
  })
}

/**
 * Removes a bare directory that has no HEAD, so the rename can take its place.
 * The caller holds the repo lock.
 */
function removeHeadless(bare: string): Effect.Effect<void, CodeError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    if (yield* hasHead(bare)) return
    const fs = yield* FileSystem.FileSystem
    const exists = yield* fs.exists(bare).pipe(Effect.mapError((error) => codeFailure(error.message)))
    if (!exists) return
    yield* fs.remove(bare, { recursive: true, force: true }).pipe(Effect.mapError((error) => codeFailure(error.message)))
  })
}

/**
 * True when the bare clone already has a HEAD file.
 */
function hasHead(bare: string): Effect.Effect<boolean, CodeError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    return yield* fs.exists(path.join(bare, "HEAD")).pipe(Effect.mapError((error) => codeFailure(error.message)))
  })
}

/**
 * Runs the clone. A failure deletes the temp directory and returns the error.
 */
function cloneInto(
  tmp: string,
  url: string,
  limits: GitLimits,
  launch?: GitRun,
): Effect.Effect<CodeError | undefined, CodeError, FileSystem.FileSystem | VaultLogger> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    yield* fs.remove(tmp, { recursive: true, force: true }).pipe(Effect.ignore)
    yield* logGit("clone")
    const failed = yield* runGit(cloneArgs(url, tmp, limits.fileProtocol), limits, launch).pipe(Effect.match({
      onFailure: (error) => error,
      onSuccess: () => undefined,
    }))
    if (failed === undefined) return undefined
    yield* fs.remove(tmp, { recursive: true, force: true }).pipe(Effect.ignore)
    return failed
  })
}

/**
 * Removes `<name>.tmp-<pid>` directories whose pid is not alive.
 */
function removeDeadTemps(dir: string, bareName: string): Effect.Effect<void, CodeError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const names = yield* namesOrNone(fs, dir)
    const prefix = `${bareName}.tmp-`
    for (const name of names) {
      if (!deadTemp(name, prefix)) continue
      yield* fs.remove(path.join(dir, name), { recursive: true, force: true }).pipe(Effect.ignore)
    }
  })
}

/**
 * True when `name` is a temp clone whose pid is dead.
 */
function deadTemp(name: string, prefix: string): boolean {
  if (!name.startsWith(prefix)) return false
  const pidText = name.slice(prefix.length)
  if (!/^[0-9]+$/u.test(pidText)) return false
  return !pidAlive(Number(pidText))
}

/**
 * Records which git subcommand is about to run.
 */
export function logGit(command: string): Effect.Effect<void, never, VaultLogger> {
  return Effect.gen(function* () {
    const logger = yield* VaultLogger
    yield* logger.log(`code git ${command}`)
  })
}
