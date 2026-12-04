import path from "node:path"
import { Effect, FileSystem, Option } from "effect"
import { repoKey } from "../identity/repo-key.ts"
import { VaultLogger } from "../log/vault-logger.ts"
import { CLONE_IDLE_MS } from "./constants.ts"
import type { CodeError } from "./code-error.ts"
import { withCodeLock } from "./lock.ts"
import { listWorktrees } from "./prune-worktrees.ts"

const GIT_DIR = ".git"

/**
 * Removes bare clones that have no worktrees and have not been fetched for 30 days.
 * A lock that is already held is skipped. A symlink owner or clone is skipped.
 * This effect does not fail the caller.
 */
export function sweepClones(
  cacheRoot: string,
  nowMs: number,
): Effect.Effect<void, never, FileSystem.FileSystem | VaultLogger> {
  return Effect.gen(function* () {
    const bares = yield* bareClones(cacheRoot)
    for (const bare of bares) yield* sweepOne(bare, nowMs)
  })
}

/**
 * One bare clone, under its lock, when it is idle. An entry named `.git` is not a clone.
 */
function sweepOne(bare: string, nowMs: number): Effect.Effect<void, never, FileSystem.FileSystem | VaultLogger> {
  const repoDir = repoDirOf(path.dirname(bare), path.basename(bare))
  if (repoDir === undefined) return Effect.void
  return withCodeLock(lockOf(repoDir), removeIdle(bare, repoDir, nowMs), 1, 0).pipe(
    Effect.match({ onFailure: () => undefined, onSuccess: () => undefined }),
  )
}

/**
 * Deletes the clone, the worktree folder, the scope file, and the last-fetch file.
 * Refuses to delete the owner directory itself.
 */
function removeIdle(bare: string, repoDir: string, nowMs: number): Effect.Effect<void, CodeError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    if (samePath(repoDir, path.dirname(bare))) return
    if ((yield* listWorktrees(repoDir)).length > 0) return
    if (!(yield* fetchOld(lastFetchOf(repoDir), nowMs))) return
    const fs = yield* FileSystem.FileSystem
    yield* fs.remove(bare, { recursive: true, force: true }).pipe(Effect.ignore)
    yield* fs.remove(repoDir, { recursive: true, force: true }).pipe(Effect.ignore)
    yield* fs.remove(`${repoDir}.scopes.json`, { force: true }).pipe(Effect.ignore)
    yield* fs.remove(lastFetchOf(repoDir), { force: true }).pipe(Effect.ignore)
  })
}

/**
 * True when `.last-fetch` is older than 30 days. A missing file is not old.
 */
function fetchOld(file: string, nowMs: number): Effect.Effect<boolean, never, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const info = yield* fs.stat(file).pipe(Effect.match({ onFailure: () => undefined, onSuccess: (value) => value }))
    if (info === undefined) return false
    return Option.match(info.mtime, {
      onNone: () => false,
      onSome: (mtime) => nowMs - mtime.getTime() > CLONE_IDLE_MS,
    })
  })
}

/**
 * Real `*.git` directories one owner level under the cache. Symlinks are not followed:
 * a directory entry's type is its own, never its target's.
 */
function bareClones(cacheRoot: string): Effect.Effect<readonly string[], never, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const owners = yield* realDirs(cacheRoot)
    const found: string[] = []
    for (const owner of owners) {
      const ownerDir = path.join(cacheRoot, owner)
      const names = yield* realDirs(ownerDir)
      for (const name of names) {
        if (repoDirOf(ownerDir, name) !== undefined) found.push(path.join(ownerDir, name))
      }
    }
    return found
  })
}

/**
 * Names of the real directories in `dir`, not symlinks. None when it cannot be read.
 */
function realDirs(dir: string): Effect.Effect<readonly string[], never, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const entries = yield* fs.readDirectoryEntries(dir).pipe(Effect.match({
      onFailure: (): readonly FileSystem.DirectoryEntry[] => [],
      onSuccess: (value) => value,
    }))
    return entries.filter((entry) => entry.type === "Directory").map((entry) => entry.name)
  })
}

/**
 * The worktree folder for `<repo>.git`, when the repo name is a non-empty repo key.
 * The name `.git` is never a clone, and the folder must not be the owner directory.
 */
function repoDirOf(ownerDir: string, name: string): string | undefined {
  const repo = repoName(name)
  if (repo === undefined) return undefined
  const repoDir = path.join(ownerDir, repo)
  if (samePath(repoDir, ownerDir)) return undefined
  return repoDir
}

/**
 * The text before `.git`, when that text passes `repoKey`.
 */
function repoName(name: string): string | undefined {
  if (name === GIT_DIR || name.includes(".tmp-") || !name.endsWith(GIT_DIR)) return undefined
  const repo = name.slice(0, -GIT_DIR.length)
  if (repo.length === 0 || repoKey(repo).length === 0) return undefined
  return repo
}

/**
 * True when both paths are the same directory.
 */
function samePath(left: string, right: string): boolean {
  return path.resolve(left) === path.resolve(right)
}

/**
 * `<repo>.lock` beside `<repo>.git`.
 */
function lockOf(repoDir: string): string {
  return `${repoDir}.lock`
}

/**
 * `<repo>.last-fetch` beside the worktree folder.
 */
function lastFetchOf(repoDir: string): string {
  return `${repoDir}.last-fetch`
}
