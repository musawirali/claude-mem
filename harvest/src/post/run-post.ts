import { Effect, FileSystem, Path } from "effect"
import { ChildProcessSpawner } from "effect/process"
import type { PrRef } from "../domain/pr-ref.ts"
import { prRefKey } from "../domain/pr-ref.ts"
import { BadArgumentsError } from "../errors/bad-arguments-error.ts"
import type { HarvestError } from "../errors/exit-code-for.ts"
import { OwnPrError } from "../errors/own-pr-error.ts"
import type { GhLogger } from "../github/gh-call.ts"
import { isMe } from "../github/is-me.ts"
import type { GhSpawner } from "../github/run-gh.ts"
import { VaultLogger } from "../log/vault-logger.ts"
import { ACTOR_USER, EVENT_APPROVE, EVENT_INVALID, SUMMARY_REQUIRED } from "./constants.ts"
import { isReviewEvent } from "./event.ts"
import { fetchTarget, type ReviewTarget } from "./fetch-target.ts"
import { parseReview } from "./parse-review.ts"
import { placeComments, type PlacedReview } from "./place-comments.ts"
import { readBrief } from "./read-brief.ts"
import { requireText } from "./require-text.ts"
import type { GithubReview, ParsedReview, PostResult, ReviewEvent } from "./review-schema.ts"
import { submitReview } from "./submit-review.ts"
import { linesByPath } from "./valid-lines.ts"

/** Everything the live command and the tests pass in. */
export interface PostInput {
  readonly pr: PrRef
  readonly event: string
  readonly vaultDir: string
  readonly spawner: GhSpawner
  readonly logger: GhLogger
  readonly fs: FileSystem.FileSystem
  readonly path: Path.Path
}

/**
 * Posts the latest review section. Own pull requests exit 6 before the POST.
 * The vault is only read.
 */
export function runPost(input: PostInput): Effect.Effect<PostResult, HarvestError> {
  return Effect.gen(function* () {
    if (!isReviewEvent(input.event)) return yield* new BadArgumentsError({ message: EVENT_INVALID })
    const review = yield* loadReview(input)
    yield* requireText(input.event, review)
    const target = yield* fetchTarget(input.spawner, input.logger, input.pr)
    yield* rejectOwn(input.logger, input.pr, target)
    return yield* publish(input.event, input, review, target)
  })
}

/**
 * The live command. It uses the process spawner and writes nothing but log lines.
 */
export function runPostLive(
  pr: PrRef,
  event: string,
  vaultDir: string,
): Effect.Effect<
  PostResult,
  HarvestError,
  ChildProcessSpawner.ChildProcessSpawner | VaultLogger | FileSystem.FileSystem | Path.Path
> {
  return Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const logger = yield* VaultLogger
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    return yield* runPost({ pr, event, vaultDir, spawner, logger, fs, path })
  })
}

/**
 * Reads and parses the brief before any GitHub call.
 */
function loadReview(input: PostInput): Effect.Effect<ParsedReview, HarvestError> {
  return Effect.gen(function* () {
    const markdown = yield* readBrief(input.fs, input.path, input.vaultDir, input.pr, input.logger)
    return yield* parseReview(markdown)
  })
}

/**
 * Exit 6 when the author login is the viewer. Case does not matter. No POST runs.
 */
function rejectOwn(logger: GhLogger, pr: PrRef, target: ReviewTarget): Effect.Effect<void, OwnPrError> {
  const actor = target.author === null ? null : { login: target.author, typename: ACTOR_USER }
  if (!isMe(actor, target.login)) return Effect.void
  const key = prRefKey(pr)
  return logger.log(`skip own PR ${key}`).pipe(Effect.andThen(Effect.fail(new OwnPrError({ message: `own PR ${key}` }))))
}

/**
 * Places comments and posts once. `commit_id` is the head SHA just fetched.
 */
function publish(
  event: ReviewEvent,
  input: PostInput,
  review: ParsedReview,
  target: ReviewTarget,
): Effect.Effect<PostResult, HarvestError> {
  const placed = placeComments(review.summary, review.comments, linesByPath(target.files))
  if (event !== EVENT_APPROVE && placed.body.length === 0) {
    return Effect.fail(new BadArgumentsError({ message: SUMMARY_REQUIRED }))
  }
  return Effect.gen(function* () {
    const posted = yield* submitReview(input.spawner, input.logger, input.pr, {
      commit_id: target.sha,
      event,
      body: placed.body,
      comments: placed.comments,
    })
    return resultOf(event, target.sha, placed, posted)
  })
}

/**
 * The stdout object. Field order is the contract.
 */
function resultOf(event: ReviewEvent, sha: string, placed: PlacedReview, posted: GithubReview): PostResult {
  return { url: posted.html_url, id: posted.id, event, headSha: sha, inline: placed.inline, inBody: placed.inBody }
}
