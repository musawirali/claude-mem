import { Effect, FileSystem } from "effect"
import { VaultLogger } from "../log/vault-logger.ts"
import { codeFailure, type CodeError } from "./code-error.ts"
import { ensureClone } from "./ensure-clone.ts"
import { ensureWorktree } from "./ensure-worktree.ts"
import { fetchHead } from "./fetch-head.ts"
import type { FileProtocol } from "./file-protocol.ts"
import { isSha } from "./git-url.ts"
import type { GitLimits } from "./git-refusal.ts"
import { withCodeLock } from "./lock.ts"
import { pruneWorktrees } from "./prune-worktrees.ts"
import { sweepClones } from "./sweep-clones.ts"
import type { GitRun } from "./spawn-git.ts"
import { touchDir } from "./touch-file.ts"

/** What one pull-request sync needs. Paths are already inside the cache. */
export interface SyncRequest {
  readonly cacheRoot: string
  readonly bare: string
  readonly repoDir: string
  readonly worktree: string
  readonly lockDir: string
  readonly lastFetch: string
  readonly number: number
  readonly headSha: string
  readonly remoteUrl: string
  readonly fileProtocol: FileProtocol
  readonly idleDays: number
  readonly maxWorktrees: number
  readonly attempts: number
  readonly waitMs: number
}

/** The worktree that is now at the pull request's head. */
export interface SyncedTree {
  readonly worktree: string
  readonly headSha: string
}

/**
 * Clones or fetches under the repo lock, checks out `headSha`, then prunes.
 * A new head is a new worktree. An existing complete worktree is only touched.
 */
export function syncWorktree(
  request: SyncRequest,
  launch?: GitRun,
): Effect.Effect<SyncedTree, CodeError, FileSystem.FileSystem | VaultLogger> {
  if (!isSha(request.headSha)) return Effect.fail(codeFailure("head sha is not 40 or 64 lowercase hex characters"))
  if (!Number.isSafeInteger(request.number) || request.number < 1) return Effect.fail(codeFailure("pull request number is not valid"))
  if (request.remoteUrl.length === 0) return Effect.fail(codeFailure("GH_HOST is not a hostname"))
  return Effect.gen(function* () {
    const synced = yield* withCodeLock(request.lockDir, locked(request, launch), request.attempts, request.waitMs)
    yield* sweepClones(request.cacheRoot, Date.now())
    return synced
  })
}

/**
 * The critical section: clone, fetch, worktree, touch, prune.
 */
function locked(
  request: SyncRequest,
  launch?: GitRun,
): Effect.Effect<SyncedTree, CodeError, FileSystem.FileSystem | VaultLogger> {
  const limits: GitLimits = { cacheRoot: request.cacheRoot, fileProtocol: request.fileProtocol }
  return Effect.gen(function* () {
    yield* ensureClone(request.bare, request.remoteUrl, limits, launch)
    yield* fetchHead(request.bare, request.lastFetch, request.number, request.headSha, limits, launch)
    yield* ensureWorktree(request.bare, request.worktree, request.headSha, limits, launch)
    const nowMs = Date.now()
    yield* touchDir(request.worktree, nowMs)
    yield* pruneWorktrees(request.bare, request.repoDir, limits, request.idleDays, request.maxWorktrees, nowMs, launch)
    return { worktree: request.worktree, headSha: request.headSha }
  })
}
