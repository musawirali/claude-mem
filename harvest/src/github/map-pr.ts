import { GHOST_LOGIN } from "../constants.ts"
import type { Actor } from "../domain/actor.ts"
import type { CiState, CommentRecord, CommitRecord, FileRecord, ReviewRecord, ThreadRecord } from "../domain/pull-request-record.ts"
import { interpretCommits, type CommitNode } from "./interpret-ci.ts"
import { toConnection, type Connection } from "./connection.ts"
import {
  FileNodeSchema,
  FilesDataSchema,
  InitialDataSchema,
  IssueCommentSchema,
  IssueCommentsDataSchema,
  ReviewNodeSchema,
  ReviewsDataSchema,
  ThreadCommentsDataSchema,
  ThreadNodeSchema,
  ThreadsDataSchema,
} from "./pr-schema.ts"

/** A thread plus the cursor for its comment connection. */
export interface ThreadDraft {
  readonly record: ThreadRecord
  readonly hasNextPage: boolean
  readonly endCursor: string | null
}

/** The first query, already mapped. Null repository or pull request means it is gone. */
export interface InitialPull {
  readonly title: string
  readonly url: string
  readonly state: string
  readonly merged: boolean
  readonly baseRefName: string
  readonly headRefName: string
  readonly headSha: string
  readonly body: string
  readonly isDraft: boolean
  readonly createdAt: string
  readonly updatedAt: string
  readonly labels: readonly string[]
  readonly ciState: CiState
  readonly ciFailing: readonly string[]
  readonly commits: readonly CommitRecord[]
  readonly additions: number
  readonly deletions: number
  readonly changedFiles: number
  readonly authorLogin: string
  readonly files: Connection<FileRecord>
  readonly reviews: Connection<ReviewRecord>
  readonly threads: Connection<ThreadDraft>
  readonly issueComments: Connection<CommentRecord>
}

type ActorRaw = { readonly login: string; readonly __typename: string }

/**
 * Copies an actor into the domain type.
 */
function toActor(actor: ActorRaw | null): Actor | null {
  if (actor === null) return null
  return { login: actor.login, typename: actor.__typename }
}

/**
 * Maps a file node.
 */
function toFile(node: typeof FileNodeSchema.Type): FileRecord {
  return { path: node.path, additions: node.additions, deletions: node.deletions }
}

/**
 * Maps a review. A null body is stored as an empty string.
 */
function toReview(node: typeof ReviewNodeSchema.Type): ReviewRecord {
  return {
    author: toActor(node.author),
    state: node.state,
    body: node.body ?? "",
    submittedAt: node.submittedAt,
    createdAt: node.createdAt,
    url: node.url,
    commitOid: node.commit?.oid ?? null,
  }
}

/**
 * Maps a thread comment or a conversation comment.
 */
function toComment(node: typeof IssueCommentSchema.Type, diffHunk: string | null): CommentRecord {
  return {
    id: node.id,
    author: toActor(node.author),
    body: node.body ?? "",
    createdAt: node.createdAt,
    url: node.url,
    diffHunk,
  }
}

/**
 * Maps a thread and remembers whether its comments continue.
 */
function toThread(node: typeof ThreadNodeSchema.Type): ThreadDraft {
  const comments = toConnection(node.comments.pageInfo, node.comments.nodes, (comment) => toComment(comment, comment.diffHunk))
  return {
    record: {
      id: node.id,
      isResolved: node.isResolved,
      isOutdated: node.isOutdated,
      path: node.path,
      line: node.line,
      originalLine: node.originalLine,
      comments: comments.nodes,
    },
    hasNextPage: comments.hasNextPage,
    endCursor: comments.endCursor,
  }
}

/**
 * Copies the fields context and queue print. Missing ones become empty values so an older payload still decodes.
 */
function liveFields(pull: {
  readonly headRefName?: string | undefined
  readonly headRefOid?: string | undefined
  readonly body?: string | null | undefined
  readonly isDraft?: boolean | undefined
  readonly createdAt?: string | undefined
  readonly updatedAt?: string | undefined
  readonly labels?: { readonly nodes: readonly ({ readonly name: string } | null)[] | null } | undefined
  readonly commits?: { readonly nodes: readonly (CommitNode | null)[] | null } | undefined
}): Pick<InitialPull, "headRefName" | "headSha" | "body" | "isDraft" | "createdAt" | "updatedAt" | "labels" | "ciState" | "ciFailing" | "commits"> {
  const labels = (pull.labels?.nodes ?? []).flatMap((node) => (node === null ? [] : [node.name]))
  const commits = (pull.commits?.nodes ?? []).flatMap((node) => (node === null ? [] : [node]))
  const ci = interpretCommits(commits)
  return {
    headRefName: pull.headRefName ?? "",
    headSha: pull.headRefOid ?? "",
    body: pull.body ?? "",
    isDraft: pull.isDraft ?? false,
    createdAt: pull.createdAt ?? "",
    updatedAt: pull.updatedAt ?? "",
    labels,
    ciState: ci.ciState,
    ciFailing: ci.ciFailing,
    commits: ci.commits,
  }
}

/**
 * Maps the first query. Returns null when GitHub has no such pull request.
 */
export function mapInitial(data: typeof InitialDataSchema.Type): InitialPull | null {
  const pull = data.repository?.pullRequest
  if (pull === undefined || pull === null || data.repository === null) return null
  const live = liveFields(pull)
  return {
    title: pull.title,
    url: pull.url,
    state: pull.state,
    merged: pull.merged,
    baseRefName: pull.baseRefName,
    ...live,
    additions: pull.additions,
    deletions: pull.deletions,
    changedFiles: pull.changedFiles,
    authorLogin: pull.author?.login ?? GHOST_LOGIN,
    files: toConnection(pull.files.pageInfo, pull.files.nodes, toFile),
    reviews: toConnection(pull.reviews.pageInfo, pull.reviews.nodes, toReview),
    threads: toConnection(pull.reviewThreads.pageInfo, pull.reviewThreads.nodes, toThread),
    issueComments: toConnection(pull.comments.pageInfo, pull.comments.nodes, (node) => toComment(node, null)),
  }
}

/**
 * Maps a follow-up file page. Null means the connection disappeared mid-sync.
 */
export function mapFiles(data: typeof FilesDataSchema.Type): Connection<FileRecord> | null {
  const files = data.repository?.pullRequest?.files
  if (files === undefined || files === null) return null
  return toConnection(files.pageInfo, files.nodes, toFile)
}

/**
 * Maps a follow-up review page.
 */
export function mapReviews(data: typeof ReviewsDataSchema.Type): Connection<ReviewRecord> | null {
  const reviews = data.repository?.pullRequest?.reviews
  if (reviews === undefined || reviews === null) return null
  return toConnection(reviews.pageInfo, reviews.nodes, toReview)
}

/**
 * Maps a follow-up thread page.
 */
export function mapThreads(data: typeof ThreadsDataSchema.Type): Connection<ThreadDraft> | null {
  const threads = data.repository?.pullRequest?.reviewThreads
  if (threads === undefined || threads === null) return null
  return toConnection(threads.pageInfo, threads.nodes, toThread)
}

/**
 * Maps a follow-up conversation-comment page.
 */
export function mapIssueComments(data: typeof IssueCommentsDataSchema.Type): Connection<CommentRecord> | null {
  const comments = data.repository?.pullRequest?.comments
  if (comments === undefined || comments === null) return null
  return toConnection(comments.pageInfo, comments.nodes, (node) => toComment(node, null))
}

/**
 * Maps a follow-up page of comments on one thread.
 */
export function mapThreadComments(data: typeof ThreadCommentsDataSchema.Type): Connection<CommentRecord> | null {
  const comments = data.node?.comments
  if (comments === undefined || comments === null) return null
  return toConnection(comments.pageInfo, comments.nodes, (node) => toComment(node, node.diffHunk))
}
