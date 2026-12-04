import { Effect, FileSystem } from "effect"
import { assertInside } from "./assert-inside.ts"
import { codeFailure, type CodeError } from "./code-error.ts"
import { CLONE_TIMEOUT_MS, FETCH_TIMEOUT_MS, GIT_TIMEOUT_MS, WORKTREE_ADD_TIMEOUT_MS } from "./constants.ts"
import { gitChildEnv } from "./git-env.ts"
import { gitConfigArgs } from "./git-config.ts"
import { gitRefusal, guardedPaths, type GitLimits } from "./git-refusal.ts"
import { processFailure, runProcess, type ProcessText } from "./run-process.ts"
import { runNulProcess } from "./stream-nul.ts"
import type { FileProtocol } from "./file-protocol.ts"

/** Runs git arguments that have already passed the allowlist. */
export interface GitRun {
  readonly run: (
    args: readonly string[],
    env: Record<string, string>,
    timeoutMs: number,
  ) => Effect.Effect<ProcessText, CodeError>
}

/** The `git` on `PATH`. Tests pass another `GitRun` to prove a refusal never starts it. */
export const realGit: GitRun = {
  run: (args, env, timeoutMs) => Effect.tryPromise({
    try: () => runProcess("git", args, env, timeoutMs),
    catch: (error) => processFailure("git", error),
  }),
}

/**
 * Refuses a bad argument list or a path that escapes the cache, then runs git.
 */
export function spawnGit(
  args: readonly string[],
  limits: GitLimits,
  launch: GitRun = realGit,
): Effect.Effect<ProcessText, CodeError, FileSystem.FileSystem> {
  const refused = gitRefusal(args, limits)
  if (refused !== null) return Effect.fail(codeFailure(refused))
  return launchInside(args, limits, launch)
}

/**
 * Checks real paths, then starts the process.
 */
function launchInside(
  args: readonly string[],
  limits: GitLimits,
  launch: GitRun,
): Effect.Effect<ProcessText, CodeError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    yield* assertInside(limits.cacheRoot, guardedPaths(args, limits.fileProtocol))
    return yield* launch.run(args, gitChildEnv(process.env), commandTimeout(args, limits.fileProtocol))
  })
}

/**
 * Paths from `ls-tree -z`. The live runner parses NUL as chunks arrive.
 * A test runner's stdout is split the same way.
 */
export function runGitPaths(
  args: readonly string[],
  limits: GitLimits,
  launch: GitRun = realGit,
): Effect.Effect<readonly string[], CodeError, FileSystem.FileSystem> {
  if (launch !== realGit) return splitListed(args, limits, launch)
  return streamListed(args, limits)
}

/**
 * stdout of a git command that exited 0. Any other exit is a code error.
 */
export function runGit(
  args: readonly string[],
  limits: GitLimits,
  launch: GitRun = realGit,
): Effect.Effect<string, CodeError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const result = yield* spawnGit(args, limits, launch)
    if (result.exitCode !== 0) return yield* gitFailed(result)
    return result.stdout
  })
}

/**
 * NUL-separated stdout from a test runner.
 */
function splitListed(
  args: readonly string[],
  limits: GitLimits,
  launch: GitRun,
): Effect.Effect<readonly string[], CodeError, FileSystem.FileSystem> {
  return runGit(args, limits, launch).pipe(Effect.map((text) => text.split("\0").filter((line) => line.length > 0)))
}

/**
 * `ls-tree -z` parsed from the pipe. The full listing is never one string.
 */
function streamListed(
  args: readonly string[],
  limits: GitLimits,
): Effect.Effect<readonly string[], CodeError, FileSystem.FileSystem> {
  const refused = gitRefusal(args, limits)
  if (refused !== null) return Effect.fail(codeFailure(refused))
  return Effect.gen(function* () {
    yield* assertInside(limits.cacheRoot, guardedPaths(args, limits.fileProtocol))
    const result = yield* Effect.tryPromise({
      try: () => runNulProcess("git", args, gitChildEnv(process.env), commandTimeout(args, limits.fileProtocol)),
      catch: (error) => processFailure("git", error),
    })
    if (result.exitCode !== 0) return yield* codeFailure(result.stderr.length > 0 ? result.stderr : "git failed")
    return result.parts
  })
}

/**
 * stderr when git wrote any, otherwise stdout.
 */
function gitFailed(result: ProcessText): CodeError {
  const text = result.stderr.trim().length > 0 ? result.stderr : result.stdout
  return codeFailure(text.length > 0 ? text : "git failed")
}

/**
 * Clone, fetch, and worktree add have their own limits. Everything else is two minutes.
 */
function commandTimeout(args: readonly string[], protocol: FileProtocol): number {
  const tail = args.slice(gitConfigArgs(protocol).length)
  if (tail[0] === "clone") return CLONE_TIMEOUT_MS
  if (tail[2] === "fetch") return FETCH_TIMEOUT_MS
  if (tail[2] === "worktree" && tail[3] === "add") return WORKTREE_ADD_TIMEOUT_MS
  return GIT_TIMEOUT_MS
}
