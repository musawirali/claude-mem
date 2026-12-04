import { Duration, Effect, FileSystem } from "effect"
import { VaultLogger } from "../log/vault-logger.ts"
import { FETCH_RETRY_MS, HEAD_NOT_READY } from "./constants.ts"
import { codeFailure, type CodeError } from "./code-error.ts"
import { logGit } from "./ensure-clone.ts"
import { catFileExistsArgs, fetchPullArgs } from "./git-args.ts"
import type { GitLimits } from "./git-refusal.ts"
import { spawnGit, type GitRun } from "./spawn-git.ts"
import { touchFile } from "./touch-file.ts"

/**
 * Fetches the pull-request head. Waits five seconds and fetches once more when the commit is missing.
 */
export function fetchHead(
  bare: string,
  lastFetch: string,
  pr: number,
  sha: string,
  limits: GitLimits,
  launch?: GitRun,
): Effect.Effect<void, CodeError, FileSystem.FileSystem | VaultLogger> {
  return Effect.gen(function* () {
    yield* fetchOnce(bare, lastFetch, pr, limits, launch)
    if (yield* hasCommit(bare, sha, limits, launch)) return
    yield* Effect.sleep(Duration.millis(FETCH_RETRY_MS))
    yield* fetchOnce(bare, lastFetch, pr, limits, launch)
    if (yield* hasCommit(bare, sha, limits, launch)) return
    return yield* codeFailure(HEAD_NOT_READY)
  })
}

/**
 * One fetch, then a touch of the last-fetch file.
 */
function fetchOnce(
  bare: string,
  lastFetch: string,
  pr: number,
  limits: GitLimits,
  launch?: GitRun,
): Effect.Effect<void, CodeError, FileSystem.FileSystem | VaultLogger> {
  return Effect.gen(function* () {
    yield* logGit("fetch")
    yield* spawnGit(fetchPullArgs(bare, pr, limits.fileProtocol), limits, launch).pipe(Effect.flatMap(requireZero))
    yield* touchFile(lastFetch, Date.now())
  })
}

/**
 * True when `sha` is a commit object in the clone.
 */
function hasCommit(
  bare: string,
  sha: string,
  limits: GitLimits,
  launch?: GitRun,
): Effect.Effect<boolean, CodeError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const result = yield* spawnGit(catFileExistsArgs(bare, sha, limits.fileProtocol), limits, launch)
    return result.exitCode === 0
  })
}

/**
 * A non-zero fetch is a code error. Exit 0 keeps stderr warnings.
 */
function requireZero(result: { readonly exitCode: number; readonly stdout: string; readonly stderr: string }): Effect.Effect<void, CodeError> {
  if (result.exitCode === 0) return Effect.void
  const text = result.stderr.trim().length > 0 ? result.stderr : result.stdout
  return Effect.fail(codeFailure(text.length > 0 ? text : "git failed"))
}
