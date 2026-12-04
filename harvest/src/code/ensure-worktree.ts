import path from "node:path"
import { Effect, FileSystem } from "effect"
import { VaultLogger } from "../log/vault-logger.ts"
import { codeFailure, type CodeError } from "./code-error.ts"
import { readyPath } from "./code-layout.ts"
import { logGit } from "./ensure-clone.ts"
import { worktreeAddArgs, worktreePruneArgs } from "./git-args.ts"
import { deleteWorktree, dropReady } from "./remove-worktree.ts"
import type { GitLimits } from "./git-refusal.ts"
import { runGit, type GitRun } from "./spawn-git.ts"
import { touchDir } from "./touch-file.ts"

/**
 * The worktree at `sha` when both the folder and `.ready` exist, or a new detached worktree.
 * A folder without `.ready`, or a `.ready` file without its folder, is removed and added again.
 */
export function ensureWorktree(
  bare: string,
  worktree: string,
  sha: string,
  limits: GitLimits,
  launch?: GitRun,
): Effect.Effect<void, CodeError, FileSystem.FileSystem | VaultLogger> {
  return Effect.gen(function* () {
    const ready = yield* pathExists(readyPath(worktree))
    const dir = yield* pathExists(worktree)
    if (ready && dir) return yield* touchDir(worktree, Date.now())
    if (dir) yield* deleteWorktree(bare, worktree, limits, launch)
    else if (ready) yield* dropReady(worktree)
    yield* prune(bare, limits, launch)
    yield* addWorktree(bare, worktree, sha, limits, launch)
    yield* writeReady(worktree, sha)
  })
}

/**
 * True when `file` exists.
 */
function pathExists(file: string): Effect.Effect<boolean, CodeError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    return yield* fs.exists(file).pipe(Effect.mapError((error) => codeFailure(error.message)))
  })
}

/**
 * `worktree prune` so a removed registration does not block the next add.
 */
function prune(bare: string, limits: GitLimits, launch?: GitRun): Effect.Effect<void, CodeError, FileSystem.FileSystem | VaultLogger> {
  return Effect.gen(function* () {
    yield* logGit("worktree prune")
    yield* runGit(worktreePruneArgs(bare, limits.fileProtocol), limits, launch)
  })
}

/**
 * `worktree add --detach`.
 */
function addWorktree(
  bare: string,
  worktree: string,
  sha: string,
  limits: GitLimits,
  launch?: GitRun,
): Effect.Effect<void, CodeError, FileSystem.FileSystem | VaultLogger> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    yield* fs.makeDirectory(path.dirname(worktree), { recursive: true }).pipe(Effect.mapError((error) => codeFailure(error.message)))
    yield* logGit("worktree add")
    yield* runGit(worktreeAddArgs(bare, worktree, sha, limits.fileProtocol), limits, launch)
  })
}

/**
 * Writes `<worktree>.ready` only after add exits 0.
 */
function writeReady(worktree: string, sha: string): Effect.Effect<void, CodeError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    yield* fs.writeFileString(readyPath(worktree), `${sha}\n`).pipe(Effect.mapError((error) => codeFailure(error.message)))
  })
}
