import { Data } from "effect"

/** A 5xx or secondary rate limit. The client retries this; it never escapes the client. */
export class RetryableGithubError extends Data.TaggedError("RetryableGithubError")<{
  readonly message: string
  readonly status: number
  readonly retryAfterMs: number
}> {}
