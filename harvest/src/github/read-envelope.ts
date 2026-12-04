import { Effect, Schema } from "effect"
import { GithubApiError } from "../errors/github-api-error.ts"
import { RetryableGithubError } from "../errors/retryable-github-error.ts"
import { EnvelopeSchema } from "./pr-schema.ts"

/**
 * Reads the GraphQL `data` value. An errors array fails the call.
 * Secondary rate-limit text is retryable even when the HTTP status was 200.
 */
export function readEnvelope(input: unknown): Effect.Effect<unknown, GithubApiError | RetryableGithubError> {
  return Effect.gen(function* () {
    const envelope = yield* Schema.decodeUnknownEffect(EnvelopeSchema)(input).pipe(
      Effect.mapError((error) => new GithubApiError({ message: `graphql envelope: ${error.message}`, status: 0 })),
    )
    const errors = envelope.errors ?? []
    const message = errors.map((error) => error.message).join("; ")
    if (message.toLowerCase().includes("secondary rate limit")) {
      return yield* new RetryableGithubError({ message, status: 200, retryAfterMs: 0 })
    }
    if (errors.length > 0) return yield* new GithubApiError({ message, status: 200 })
    return envelope.data ?? null
  })
}
