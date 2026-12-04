import { Effect } from "effect"
import { isSafePrName, type PrRef } from "../domain/pr-ref.ts"
import { GhUnavailableError } from "../errors/gh-unavailable-error.ts"
import { GithubApiError } from "../errors/github-api-error.ts"
import { POST_UNKNOWN_MESSAGE, PostUnknownError } from "../errors/post-unknown-error.ts"
import { reviewArgs } from "../post/endpoints.ts"
import type { GhLogger } from "./gh-call.ts"
import { runGhPostRaw, type GhPostOutcome, type GhSpawner } from "./run-gh.ts"
import { GH_NOT_ON_PATH } from "./spawn-gh.ts"
import type { AttemptError } from "./retry-schedule.ts"

const REVIEW_ENDPOINT = /^repos\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)\/pulls\/(\d+)\/reviews$/u
const POST_SHAPE_REFUSED = "review post arguments do not match"
const POST_ENDPOINT_REQUIRED = "review post endpoint is not a pull request review"
const HTTP_SUCCESS_MIN = 200
const HTTP_SUCCESS_MAX = 299
const HTTP_CLIENT_ERROR_MIN = 400
const HTTP_CLIENT_ERROR_MAX = 499
const REFUSAL_TEXT_MAX = 300
const REFUSAL_EMPTY = "GitHub refused the review"

/**
 * Sends one review. There is no retry: a timeout or a 5xx may already have landed.
 * The body is stdin. It is never placed in the argument list.
 */
export function ghPostOnce(
  spawner: GhSpawner,
  logger: GhLogger,
  label: string,
  args: readonly string[],
  body: Uint8Array,
): Effect.Effect<string, GithubApiError | GhUnavailableError | PostUnknownError> {
  const refused = postShapeRefusal(args)
  if (refused !== null) return Effect.fail(new GithubApiError({ message: refused, status: 0 }))
  return sendOnce(spawner, logger, label, args, body)
}

/**
 * One `gh` process. The outcome comes from the HTTP status alone, never from body or stderr text.
 */
function sendOnce(
  spawner: GhSpawner,
  logger: GhLogger,
  label: string,
  args: readonly string[],
  body: Uint8Array,
): Effect.Effect<string, GithubApiError | GhUnavailableError | PostUnknownError> {
  return Effect.gen(function* () {
    yield* logger.log(`github ${label}`)
    const outcome = yield* runGhPostRaw(spawner, args, body).pipe(Effect.mapError(spawnOutcome))
    return yield* statusOutcome(outcome)
  })
}

/**
 * `gh` not on PATH never sent the request: exit 3. Any other failure may have sent it: exit 7.
 */
function spawnOutcome(error: AttemptError): GhUnavailableError | PostUnknownError {
  if (error._tag === "GhUnavailableError" && error.message === GH_NOT_ON_PATH) return error
  return unknownOutcome()
}

/**
 * 2xx: posted. 4xx: GitHub refused it, nothing was posted (exit 4). Anything else, or no status: unknown (exit 7).
 */
function statusOutcome(outcome: GhPostOutcome): Effect.Effect<string, GithubApiError | PostUnknownError> {
  const status = outcome.status
  if (status === null) return Effect.fail(unknownOutcome())
  if (status >= HTTP_SUCCESS_MIN && status <= HTTP_SUCCESS_MAX) return Effect.succeed(outcome.body)
  if (status >= HTTP_CLIENT_ERROR_MIN && status <= HTTP_CLIENT_ERROR_MAX) {
    return Effect.fail(new GithubApiError({ message: refusalText(outcome.body), status }))
  }
  return Effect.fail(unknownOutcome())
}

/**
 * GitHub's answer on one line, for the engineer. Empty becomes a fixed message.
 */
function refusalText(body: string): string {
  const text = body.replaceAll("\n", " ").trim().slice(0, REFUSAL_TEXT_MAX)
  return text.length === 0 ? REFUSAL_EMPTY : text
}

/**
 * The review may have landed. The caller must not try again.
 */
function unknownOutcome(): PostUnknownError {
  return new PostUnknownError({ message: POST_UNKNOWN_MESSAGE })
}

/**
 * The argument list must be exactly `reviewArgs` for the endpoint's pull request.
 */
function postShapeRefusal(args: readonly string[]): string | null {
  const pr = reviewEndpoint(args.at(-1))
  if (pr === null) return POST_ENDPOINT_REQUIRED
  if (!sameList(args, reviewArgs(pr))) return POST_SHAPE_REFUSED
  return null
}

/**
 * The owner, repo and number in a review URL, or null when a segment could leave the path.
 */
function reviewEndpoint(endpoint: string | undefined): PrRef | null {
  if (endpoint === undefined) return null
  const match = REVIEW_ENDPOINT.exec(endpoint)
  const owner = match?.[1]
  const repo = match?.[2]
  const raw = match?.[3]
  if (owner === undefined || repo === undefined || raw === undefined) return null
  if (!isSafePrName(owner) || !isSafePrName(repo)) return null
  const number = Number(raw)
  if (!Number.isSafeInteger(number) || number <= 0) return null
  return { owner, repo, number }
}

/**
 * True when both lists are the same length and the same strings, in order.
 */
function sameList(args: readonly string[], expected: readonly string[]): boolean {
  if (args.length !== expected.length) return false
  return args.every((arg, index) => arg === expected[index])
}
