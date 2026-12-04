import { Effect, FileSystem } from "effect"
import { VaultLogger } from "../log/vault-logger.ts"
import { assertInside } from "./assert-inside.ts"
import { GIT_PATH_REFUSED } from "./constants.ts"
import { codeFailure, type CodeError } from "./code-error.ts"
import { readyPath } from "./code-layout.ts"
import { logGit } from "./ensure-clone.ts"
import { worktreeRemoveArgs } from "./git-args.ts"
import type { GitLimits } from "./git-refusal.ts"
import { runGit, type GitRun } from "./spawn-git.ts"

/**
 * `git worktree remove --force`, then the sibling `.ready` file.
 * A path refusal is not followed by a filesystem delete. Any other failure
 * deletes the directory only after its real path is inside the cache.
 */
export function deleteWorktree(
  bare: string,
  worktree: string,
  limits: GitLimits,
  launch?: GitRun,
): Effect.Effect<void, CodeError, FileSystem.FileSystem | VaultLogger> {
  return Effect.gen(function* () {
    yield* logGit("worktree remove")
    const failed = yield* runGit(worktreeRemoveArgs(bare, worktree, limits.fileProtocol), limits, launch).pipe(Effect.match({
      onFailure: (error) => error,
      onSuccess: () => undefined,
    }))
    if (failed !== undefined) yield* fallback(worktree, limits, failed)
    yield* dropReady(worktree)
  })
}

/**
 * Deletes `<worktree>.ready`. A missing file is fine.
 */
export function dropReady(worktree: string): Effect.Effect<void, CodeError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    yield* fs.remove(readyPath(worktree), { force: true }).pipe(Effect.mapError((error) => codeFailure(error.message)))
  })
}

/**
 * Deletes the directory after `assertInside`. A path refusal is returned as-is.
 */
function fallback(
  worktree: string,
  limits: GitLimits,
  failed: CodeError,
): Effect.Effect<void, CodeError, FileSystem.FileSystem> {
  if (failed.message === GIT_PATH_REFUSED) return Effect.fail(failed)
  return Effect.gen(function* () {
    yield* assertInside(limits.cacheRoot, [worktree])
    const fs = yield* FileSystem.FileSystem
    yield* fs.remove(worktree, { recursive: true, force: true }).pipe(Effect.mapError((error) => codeFailure(error.message)))
  })
}
