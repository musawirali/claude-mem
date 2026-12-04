import { Effect, Schema } from "effect"
import { GithubApiError } from "../errors/github-api-error.ts"
import { ReviewRequest, type InlineComment, type ReviewEvent } from "./review-schema.ts"

/** Fields of the review JSON before it is checked. */
export interface ReviewFields {
  readonly commit_id: string
  readonly event: ReviewEvent
  readonly body: string
  readonly comments: readonly InlineComment[]
}

/**
 * Encodes the review body. The result is the stdin bytes' text, never an argument.
 */
export function reviewJson(fields: ReviewFields): Effect.Effect<string, GithubApiError> {
  return Schema.decodeUnknownEffect(ReviewRequest)(fields).pipe(
    Effect.map((decoded) => JSON.stringify(decoded)),
    Effect.mapError((error) => new GithubApiError({ message: `review body: ${error.message}`, status: 0 })),
  )
}
