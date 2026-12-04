import { Effect, Ref } from "effect"
import { GhUnavailableError } from "../errors/gh-unavailable-error.ts"
import { GithubApiError } from "../errors/github-api-error.ts"
import { rateLimitWaitMs } from "./rate-limit-wait.ts"
import { readOnlyRefusal } from "./read-only-guard.ts"
import { githubRetrySchedule } from "./retry-schedule.ts"
import { runGhOnce, type GhSpawner } from "./run-gh.ts"

/** Logger method the client calls. The live logger already closed over the filesystem. */
export interface GhLogger {
  readonly log: (message: string) => Effect.Effect<void>
}

/**
 * Runs a read-only `gh` call. A REST body flag, a non-GET method, or a GraphQL mutation
 * fails before spawn. Accepted calls are counted and retried on 5xx and secondary rate limits.
 */
export function ghCall(
  spawner: GhSpawner,
  logger: GhLogger,
  calls: Ref.Ref<number>,
  label: string,
  args: readonly string[],
): Effect.Effect<string, GithubApiError | GhUnavailableError> {
  const refused = readOnlyRefusal(args)
  if (refused !== null) {
    return logger.log(`refused ${label}: ${refused}`).pipe(
      Effect.andThen(Effect.fail(new GithubApiError({ message: refused, status: 0 }))),
    )
  }
  return attemptGh(spawner, logger, calls, label, args)
}

/**
 * Runs `gh` and retries 5xx and secondary rate limits. The guard has already accepted the arguments.
 */
function attemptGh(
  spawner: GhSpawner,
  logger: GhLogger,
  calls: Ref.Ref<number>,
  label: string,
  args: readonly string[],
): Effect.Effect<string, GithubApiError | GhUnavailableError> {
  const attempt = Effect.gen(function* () {
    yield* Ref.update(calls, (count) => count + 1)
    yield* logger.log(`github ${label}`)
    const result = yield* runGhOnce(spawner, args)
    const wait = rateLimitWaitMs(result.remaining, result.resetUnix, Date.now())
    if (wait === "over-cap") {
      return yield* new GithubApiError({ message: "GitHub rate limit reset is too far away", status: 403 })
    }
    if (wait > 0) {
      yield* logger.log(`rate limit remaining 0; waiting ${wait}ms`)
      yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, wait)))
    }
    return result.body
  })
  return attempt.pipe(
    Effect.retry({ schedule: githubRetrySchedule, while: (error) => error._tag === "RetryableGithubError" }),
    Effect.mapError((error) =>
      error._tag === "RetryableGithubError"
        ? new GithubApiError({ message: `GitHub request failed after retries: ${error.message}`, status: error.status })
        : error,
    ),
  )
}
