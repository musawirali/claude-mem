import { Effect } from "effect"
import { GhUnavailableError } from "../errors/gh-unavailable-error.ts"
import { GithubApiError } from "../errors/github-api-error.ts"
import { RetryableGithubError } from "../errors/retryable-github-error.ts"
import { classifyResponse } from "./classify-response.ts"
import { spawnGh, spawnGhRead, type GhSpawner } from "./spawn-gh.ts"
import { splitHttpMessage } from "./split-http-message.ts"
import type { AttemptError } from "./retry-schedule.ts"

export type { GhSpawner }

/** stdout text, stderr, and a numeric exit code from one `gh` process. */
interface GhProcessResult {
  readonly stdout: string
  readonly stderr: string
  readonly exitCode: number
}

/**
 * Runs `gh` and decodes stdout as text.
 * Reads go through `spawnGhRead`. The review POST passes `guarded` false.
 */
function readGh(
  spawner: GhSpawner,
  args: readonly string[],
  stdin: Uint8Array | undefined,
  guarded: boolean,
): Effect.Effect<GhProcessResult, AttemptError> {
  const running = guarded ? spawnGhRead(spawner, args) : spawnGh(spawner, args, stdin)
  return Effect.map(running, (spawned) => ({
    stdout: new TextDecoder().decode(spawned.stdout),
    stderr: spawned.stderr,
    exitCode: spawned.exitCode,
  }))
}

/** A successful body plus the rate-limit headers the next call has to honour. */
export interface GhResult {
  readonly body: string
  readonly remaining: number | null
  readonly resetUnix: number | null
}

/**
 * Reads the rate-limit headers. A missing or non-numeric header stays null.
 */
function rateHeaders(headers: ReadonlyMap<string, string>): { readonly remaining: number | null; readonly resetUnix: number | null } {
  const remaining = Number(headers.get("x-ratelimit-remaining"))
  const reset = Number(headers.get("x-ratelimit-reset"))
  return {
    remaining: Number.isFinite(remaining) ? remaining : null,
    resetUnix: Number.isFinite(reset) ? reset : null,
  }
}

/**
 * Runs one read and classifies the response. The allowlist runs before spawn.
 */
export function runGhOnce(spawner: GhSpawner, args: readonly string[]): Effect.Effect<GhResult, AttemptError> {
  return runClassified(spawner, args)
}

/** The raw answer to the review POST: the HTTP status `gh --include` printed, if any, and the body. */
export interface GhPostOutcome {
  readonly status: number | null
  readonly body: string
}

/**
 * Runs the review POST once and returns its raw status and body, unclassified.
 * This is the only path that skips the read allowlist. The caller decides the outcome by status alone.
 */
export function runGhPostRaw(
  spawner: GhSpawner,
  args: readonly string[],
  stdin: Uint8Array,
): Effect.Effect<GhPostOutcome, AttemptError> {
  return Effect.map(readGh(spawner, args, stdin, false), (result) => {
    const http = splitHttpMessage(result.stdout)
    return { status: http?.status ?? null, body: http?.body ?? result.stdout }
  })
}

/**
 * Runs one guarded read and classifies the response. Callers apply their own retry policy.
 */
function runClassified(spawner: GhSpawner, args: readonly string[]): Effect.Effect<GhResult, AttemptError> {
  return Effect.gen(function* () {
    const result = yield* readGh(spawner, args, undefined, true)
    const http = splitHttpMessage(result.stdout)
    const message = http ?? { status: result.exitCode === 0 ? 200 : 0, headers: new Map<string, string>(), body: result.stdout }
    const classified = classifyResponse(message, result.stderr, Date.now())
    const body = yield* classifiedToEffect(classified)
    const rate = rateHeaders(message.headers)
    return { body, remaining: rate.remaining, resetUnix: rate.resetUnix }
  })
}

/**
 * Turns a classification into the body or a typed error.
 */
function classifiedToEffect(classified: ReturnType<typeof classifyResponse>): Effect.Effect<string, AttemptError> {
  switch (classified._tag) {
    case "Ok":
      return Effect.succeed(classified.body)
    case "Auth":
      return Effect.fail(new GhUnavailableError({ message: classified.message }))
    case "Retry":
      return Effect.fail(new RetryableGithubError({
        message: classified.message,
        status: classified.status,
        retryAfterMs: classified.retryAfterMs,
      }))
    case "Fail":
      return Effect.fail(new GithubApiError({ message: classified.message, status: classified.status }))
  }
}
