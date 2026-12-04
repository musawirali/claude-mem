import { Effect, Ref } from "effect"
import type { PrRef } from "../domain/pr-ref.ts"
import { prRefKey } from "../domain/pr-ref.ts"
import { GhUnavailableError } from "../errors/gh-unavailable-error.ts"
import { GithubApiError } from "../errors/github-api-error.ts"
import { ghCall, type GhLogger } from "../github/gh-call.ts"
import type { GhSpawner } from "../github/run-gh.ts"
import { UserSchema } from "../github/pr-schema.ts"
import { userArgs } from "../github/gh-args.ts"
import { PULL_FILES_MAX_PAGES, PULL_FILES_PAGE_SIZE } from "./constants.ts"
import { decodeBody } from "./decode-body.ts"
import { pullArgs, pullFileArgs } from "./endpoints.ts"
import { PullFilesSchema, PullTargetSchema, type PullFile, type PullTarget } from "./pull-schema.ts"
import type { DiffFile } from "./valid-lines.ts"

/** What `post` needs from GitHub before it decides where each comment goes. */
export interface ReviewTarget {
  readonly login: string
  readonly author: string | null
  readonly sha: string
  readonly files: readonly DiffFile[]
}

/**
 * Reads the viewer, the pull request author and head SHA, and every changed file.
 * All three are GET. Nothing is posted here.
 */
export function fetchTarget(
  spawner: GhSpawner,
  logger: GhLogger,
  pr: PrRef,
): Effect.Effect<ReviewTarget, GithubApiError | GhUnavailableError> {
  return Effect.gen(function* () {
    const calls = yield* Ref.make(0)
    const login = yield* fetchLogin(spawner, logger, calls)
    const pull = yield* fetchPull(spawner, logger, calls, pr)
    const files = yield* fetchFiles(spawner, logger, calls, pr)
    return yield* targetFrom(login, pull, files)
  })
}

/**
 * The logged-in user, from `gh api user`.
 */
function fetchLogin(
  spawner: GhSpawner,
  logger: GhLogger,
  calls: Ref.Ref<number>,
): Effect.Effect<string, GithubApiError | GhUnavailableError> {
  return Effect.gen(function* () {
    const body = yield* ghCall(spawner, logger, calls, "user", userArgs())
    const user = yield* decodeBody(UserSchema, body, "user")
    return user.login
  })
}

/**
 * Author and head SHA for one pull request.
 */
function fetchPull(
  spawner: GhSpawner,
  logger: GhLogger,
  calls: Ref.Ref<number>,
  pr: PrRef,
): Effect.Effect<PullTarget, GithubApiError | GhUnavailableError> {
  return Effect.gen(function* () {
    const body = yield* ghCall(spawner, logger, calls, `pull ${prRefKey(pr)}`, pullArgs(pr))
    return yield* decodeBody(PullTargetSchema, body, "pull")
  })
}

/**
 * Every changed file, one page at a time. A short page ends the walk.
 */
function fetchFiles(
  spawner: GhSpawner,
  logger: GhLogger,
  calls: Ref.Ref<number>,
  pr: PrRef,
): Effect.Effect<readonly DiffFile[], GithubApiError | GhUnavailableError> {
  return Effect.gen(function* () {
    const files: DiffFile[] = []
    for (let page = 1; page <= PULL_FILES_MAX_PAGES; page += 1) {
      const batch = yield* fetchFilePage(spawner, logger, calls, pr, page)
      for (const file of batch) files.push(toDiffFile(file))
      if (batch.length < PULL_FILES_PAGE_SIZE) return files
    }
    yield* logger.log(`pull files stopped after ${PULL_FILES_MAX_PAGES} pages`)
    return files
  })
}

/**
 * One page of changed files.
 */
function fetchFilePage(
  spawner: GhSpawner,
  logger: GhLogger,
  calls: Ref.Ref<number>,
  pr: PrRef,
  page: number,
): Effect.Effect<readonly PullFile[], GithubApiError | GhUnavailableError> {
  return Effect.gen(function* () {
    const body = yield* ghCall(spawner, logger, calls, `files ${prRefKey(pr)} p${page}`, pullFileArgs(pr, page))
    return yield* decodeBody(PullFilesSchema, body, "pull files")
  })
}

/**
 * Refuses an empty head SHA. A rename is keyed by the new path.
 */
function targetFrom(
  login: string,
  pull: PullTarget,
  files: readonly DiffFile[],
): Effect.Effect<ReviewTarget, GithubApiError> {
  if (pull.head.sha.length === 0) return Effect.fail(new GithubApiError({ message: "pull request has no head sha", status: 0 }))
  const author = pull.user === null ? null : pull.user.login
  return Effect.succeed({ login, author, sha: pull.head.sha, files })
}

/**
 * Drops a null patch. The previous path is not stored.
 */
function toDiffFile(file: PullFile): DiffFile {
  const patch = file.patch === undefined || file.patch === null ? null : file.patch
  return { filename: file.filename, patch }
}
