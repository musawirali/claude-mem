import { Effect } from "effect"
import type { PrRef } from "../domain/pr-ref.ts"
import { prRefKey } from "../domain/pr-ref.ts"
import { GhUnavailableError } from "../errors/gh-unavailable-error.ts"
import { GithubApiError } from "../errors/github-api-error.ts"
import { POST_UNKNOWN_MESSAGE, PostUnknownError } from "../errors/post-unknown-error.ts"
import type { GhLogger } from "../github/gh-call.ts"
import { ghPostOnce } from "../github/gh-post-once.ts"
import type { GhSpawner } from "../github/run-gh.ts"
import { decodeBody } from "./decode-body.ts"
import { reviewArgs } from "./endpoints.ts"
import { reviewJson, type ReviewFields } from "./review-request.ts"
import { GithubReview } from "./review-schema.ts"

/**
 * Posts the review once. A failure is returned as-is. The caller does not try again.
 */
export function submitReview(
  spawner: GhSpawner,
  logger: GhLogger,
  pr: PrRef,
  fields: ReviewFields,
): Effect.Effect<GithubReview, GithubApiError | GhUnavailableError | PostUnknownError> {
  return Effect.gen(function* () {
    const json = yield* reviewJson(fields)
    const body = yield* ghPostOnce(spawner, logger, `post ${prRefKey(pr)}`, reviewArgs(pr), encode(json))
    return yield* decodePosted(body)
  })
}

/**
 * A 2xx body that is not a review means the POST already left. The outcome is unknown.
 */
function decodePosted(body: string): Effect.Effect<GithubReview, PostUnknownError> {
  return decodeBody(GithubReview, body, "review").pipe(
    Effect.mapError(() => new PostUnknownError({ message: POST_UNKNOWN_MESSAGE })),
  )
}

/**
 * UTF-8 bytes for the `gh` stdin stream.
 */
function encode(json: string): Uint8Array {
  return new TextEncoder().encode(json)
}
