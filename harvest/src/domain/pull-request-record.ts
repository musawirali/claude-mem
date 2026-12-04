import type { Actor } from "./actor.ts"
import type { NoteState } from "./note-state.ts"

/** One review submission on the pull request. */
export interface ReviewRecord {
  readonly author: Actor | null
  readonly state: string
  readonly body: string
  readonly submittedAt: string | null
  readonly createdAt: string
  readonly url: string
  readonly commitOid: string | null
}

/** A review-thread comment or a conversation comment. */
export interface CommentRecord {
  readonly id: string
  readonly author: Actor | null
  readonly body: string
  readonly createdAt: string
  readonly url: string
  readonly diffHunk: string | null
}

/** A review thread, including every non-bot comment once filtering has run. */
export interface ThreadRecord {
  readonly id: string
  readonly isResolved: boolean
  readonly isOutdated: boolean
  readonly path: string
  readonly line: number | null
  readonly originalLine: number | null
  readonly comments: readonly CommentRecord[]
}

/** One changed file. */
export interface FileRecord {
  readonly path: string
  readonly additions: number
  readonly deletions: number
}

/** One commit on the pull request. */
export interface CommitRecord {
  readonly oid: string
  readonly message: string
  readonly date: string
}

/** Rollup state printed by context and queue. */
export type CiState = "SUCCESS" | "FAILURE" | "PENDING" | "NONE"

/**
 * A pull request after GraphQL pagination and schema decoding.
 * `baseRefName` is kept because the contract asks for it; the note format has no field for it.
 */
export interface PullRequestRecord {
  readonly owner: string
  readonly repo: string
  readonly number: number
  readonly title: string
  readonly url: string
  readonly state: NoteState
  readonly authorLogin: string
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
  readonly files: readonly FileRecord[]
  readonly reviews: readonly ReviewRecord[]
  readonly threads: readonly ThreadRecord[]
  readonly issueComments: readonly CommentRecord[]
}
