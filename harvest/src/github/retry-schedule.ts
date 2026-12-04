import { Duration, Effect, Schedule } from "effect"
import { RETRY_BACKOFF_CAP_MS, RETRY_BASE_MS, RETRY_EXTRA_ATTEMPTS, RETRY_AFTER_CAP_MS } from "../constants.ts"
import type { GhUnavailableError } from "../errors/gh-unavailable-error.ts"
import type { GithubApiError } from "../errors/github-api-error.ts"
import { RetryableGithubError } from "../errors/retryable-github-error.ts"

/** Errors one `gh` attempt can return before the retry policy runs. */
export type AttemptError = RetryableGithubError | GithubApiError | GhUnavailableError

/**
 * Waits the longer of the backoff and `Retry-After`, with both capped.
 */
function retryDelay(duration: Duration.Duration, input: AttemptError): Duration.Duration {
  const backoff = Duration.min(duration, Duration.millis(RETRY_BACKOFF_CAP_MS))
  if (input._tag !== "RetryableGithubError") return backoff
  const retryAfter = Duration.min(Duration.millis(input.retryAfterMs), Duration.millis(RETRY_AFTER_CAP_MS))
  return Duration.max(backoff, retryAfter)
}

/**
 * Exponential backoff for GitHub 5xx and secondary rate limits.
 * Four retries follow the first attempt.
 */
export const githubRetrySchedule = Schedule.exponential(Duration.millis(RETRY_BASE_MS)).pipe(
  Schedule.setInputType<AttemptError>(),
  Schedule.modifyDelay(({ duration, input }) => Effect.succeed(retryDelay(duration, input))),
  Schedule.upTo({ times: RETRY_EXTRA_ATTEMPTS }),
)
