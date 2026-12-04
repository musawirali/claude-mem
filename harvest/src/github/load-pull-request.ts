import { Effect, Schema } from "effect"
import type { PrRef } from "../domain/pr-ref.ts"
import { noteState } from "../domain/note-state.ts"
import type { CommentRecord, FileRecord, PullRequestRecord, ReviewRecord, ThreadRecord } from "../domain/pull-request-record.ts"
import { GithubApiError } from "../errors/github-api-error.ts"
import { GhUnavailableError } from "../errors/gh-unavailable-error.ts"
import { PullRequestNotFound } from "../errors/pull-request-not-found.ts"
import { prRefKey } from "../domain/pr-ref.ts"
import { collectRest, type Connection } from "./connection.ts"
import { mapFiles, mapInitial, mapIssueComments, mapReviews, mapThreadComments, mapThreads, type ThreadDraft } from "./map-pr.ts"
import {
  FilesDataSchema,
  InitialDataSchema,
  IssueCommentsDataSchema,
  ReviewsDataSchema,
  ThreadCommentsDataSchema,
  ThreadsDataSchema,
} from "./pr-schema.ts"

/** Which page the loader wants from the GraphQL client. */
export interface GraphqlQuery {
  readonly kind: "initial" | "files" | "reviews" | "threads" | "issue-comments" | "thread-comments"
  readonly cursor: string | null
  readonly threadId: string | null
}

/** Fetches one GraphQL `data` payload. The live client runs `gh` behind this. */
export type GraphqlFetch = (
  query: GraphqlQuery,
) => Effect.Effect<unknown, GithubApiError | GhUnavailableError>

type FetchError = GithubApiError | GhUnavailableError | PullRequestNotFound

/**
 * Decodes a payload and fails the sync when the page is missing.
 */
function requireConnection<T>(page: Connection<T> | null, what: string): Effect.Effect<Connection<T>, GithubApiError> {
  if (page === null) return Effect.fail(new GithubApiError({ message: `${what} page missing`, status: 0 }))
  return Effect.succeed(page)
}

/**
 * Loads one follow-up file page.
 */
function loadFiles(fetch: GraphqlFetch, cursor: string): Effect.Effect<Connection<FileRecord>, FetchError> {
  return Effect.gen(function* () {
    const raw = yield* fetch({ kind: "files", cursor, threadId: null })
    const data = yield* Schema.decodeUnknownEffect(FilesDataSchema)(raw).pipe(
      Effect.mapError((error) => new GithubApiError({ message: `files: ${error.message}`, status: 0 })),
    )
    return yield* requireConnection(mapFiles(data), "files")
  })
}

/**
 * Loads one follow-up review page.
 */
function loadReviews(fetch: GraphqlFetch, cursor: string): Effect.Effect<Connection<ReviewRecord>, FetchError> {
  return Effect.gen(function* () {
    const raw = yield* fetch({ kind: "reviews", cursor, threadId: null })
    const data = yield* Schema.decodeUnknownEffect(ReviewsDataSchema)(raw).pipe(
      Effect.mapError((error) => new GithubApiError({ message: `reviews: ${error.message}`, status: 0 })),
    )
    return yield* requireConnection(mapReviews(data), "reviews")
  })
}

/**
 * Loads one follow-up thread page.
 */
function loadThreads(fetch: GraphqlFetch, cursor: string): Effect.Effect<Connection<ThreadDraft>, FetchError> {
  return Effect.gen(function* () {
    const raw = yield* fetch({ kind: "threads", cursor, threadId: null })
    const data = yield* Schema.decodeUnknownEffect(ThreadsDataSchema)(raw).pipe(
      Effect.mapError((error) => new GithubApiError({ message: `threads: ${error.message}`, status: 0 })),
    )
    return yield* requireConnection(mapThreads(data), "threads")
  })
}

/**
 * Loads one follow-up conversation-comment page.
 */
function loadIssueComments(fetch: GraphqlFetch, cursor: string): Effect.Effect<Connection<CommentRecord>, FetchError> {
  return Effect.gen(function* () {
    const raw = yield* fetch({ kind: "issue-comments", cursor, threadId: null })
    const data = yield* Schema.decodeUnknownEffect(IssueCommentsDataSchema)(raw).pipe(
      Effect.mapError((error) => new GithubApiError({ message: `issue comments: ${error.message}`, status: 0 })),
    )
    return yield* requireConnection(mapIssueComments(data), "issue comments")
  })
}

/**
 * Follows a thread's comment connection past the first page.
 */
function fillThread(fetch: GraphqlFetch, draft: ThreadDraft): Effect.Effect<ThreadRecord, FetchError> {
  const first: Connection<CommentRecord> = {
    nodes: draft.record.comments,
    hasNextPage: draft.hasNextPage,
    endCursor: draft.endCursor,
  }
  return Effect.gen(function* () {
    const comments = yield* collectRest(first, (cursor) =>
      Effect.gen(function* () {
        const raw = yield* fetch({ kind: "thread-comments", cursor, threadId: draft.record.id })
        const data = yield* Schema.decodeUnknownEffect(ThreadCommentsDataSchema)(raw).pipe(
          Effect.mapError((error) => new GithubApiError({ message: `thread comments: ${error.message}`, status: 0 })),
        )
        return yield* requireConnection(mapThreadComments(data), "thread comments")
      }),
    )
    return { ...draft.record, comments }
  })
}

/**
 * Fetches a pull request, following every connection past 100 items.
 */
export function loadPullRequest(ref: PrRef, fetch: GraphqlFetch): Effect.Effect<PullRequestRecord, FetchError> {
  return Effect.gen(function* () {
    const raw = yield* fetch({ kind: "initial", cursor: null, threadId: null })
    const data = yield* Schema.decodeUnknownEffect(InitialDataSchema)(raw).pipe(
      Effect.mapError((error) => new GithubApiError({ message: `pull request: ${error.message}`, status: 0 })),
    )
    const initial = mapInitial(data)
    if (initial === null) return yield* new PullRequestNotFound({ ref: prRefKey(ref) })
    const files = yield* collectRest(initial.files, (cursor) => loadFiles(fetch, cursor))
    const reviews = yield* collectRest(initial.reviews, (cursor) => loadReviews(fetch, cursor))
    const issueComments = yield* collectRest(initial.issueComments, (cursor) => loadIssueComments(fetch, cursor))
    const drafts = yield* collectRest(initial.threads, (cursor) => loadThreads(fetch, cursor))
    const threads = yield* Effect.forEach(drafts, (draft) => fillThread(fetch, draft))
    return toRecord(ref, initial, { files, reviews, threads, issueComments })
  })
}

/** The fields pagination adds to the first-page metadata. */
interface PagedBody {
  readonly files: readonly FileRecord[]
  readonly reviews: readonly ReviewRecord[]
  readonly threads: readonly ThreadRecord[]
  readonly issueComments: readonly CommentRecord[]
}

/**
 * Copies decoded metadata and the paged lists into the domain record.
 */
function toRecord(ref: PrRef, initial: NonNullable<ReturnType<typeof mapInitial>>, body: PagedBody): PullRequestRecord {
  return {
    owner: ref.owner,
    repo: ref.repo,
    number: ref.number,
    title: initial.title,
    url: initial.url,
    state: noteState(initial.state, initial.merged),
    authorLogin: initial.authorLogin,
    baseRefName: initial.baseRefName,
    headRefName: initial.headRefName,
    headSha: initial.headSha,
    body: initial.body,
    isDraft: initial.isDraft,
    createdAt: initial.createdAt,
    updatedAt: initial.updatedAt,
    labels: initial.labels,
    ciState: initial.ciState,
    ciFailing: initial.ciFailing,
    commits: initial.commits,
    additions: initial.additions,
    deletions: initial.deletions,
    changedFiles: initial.changedFiles,
    files: body.files,
    reviews: body.reviews,
    threads: body.threads,
    issueComments: body.issueComments,
  }
}
