import { Effect } from "effect"
import type { PrRef } from "../domain/pr-ref.ts"
import { prRefKey } from "../domain/pr-ref.ts"
import type { HarvestedActivity } from "../domain/harvested-activity.ts"
import type { PullRequestRecord } from "../domain/pull-request-record.ts"
import type { GhUnavailableError } from "../errors/gh-unavailable-error.ts"
import type { GithubApiError } from "../errors/github-api-error.ts"
import { GithubClient } from "../github/github-client.ts"
import { VaultLogger } from "../log/vault-logger.ts"
import { selectActivity } from "./select-activity.ts"

/** A pull request that produced a note, or one that was skipped. */
export type PreparedPull =
  | { readonly _tag: "Keep"; readonly pr: PullRequestRecord; readonly activity: HarvestedActivity }
  | { readonly _tag: "Skip" }

/**
 * Fetches one pull request and keeps it only when I left a review or a comment.
 * A deleted pull request is a skip, not a failed sync.
 */
export function preparePull(
  ref: PrRef,
  login: string,
  ignore: ReadonlySet<string>,
): Effect.Effect<PreparedPull, GithubApiError | GhUnavailableError, GithubClient | VaultLogger> {
  return Effect.gen(function* () {
    const client = yield* GithubClient
    const logger = yield* VaultLogger
    const pr = yield* client.fetchPullRequest(ref).pipe(Effect.catchTag("PullRequestNotFound", () => Effect.succeed(null)))
    if (pr === null) {
      yield* logger.log(`skip missing ${prRefKey(ref)}`)
      return { _tag: "Skip" }
    }
    const activity = selectActivity(pr, login, ignore)
    if (activity === null) {
      yield* logger.log(`skip empty ${prRefKey(ref)}`)
      return { _tag: "Skip" }
    }
    return { _tag: "Keep", pr, activity }
  })
}
