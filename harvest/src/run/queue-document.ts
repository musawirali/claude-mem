import type { CiState, FileRecord } from "../domain/pull-request-record.ts"
import type { HotSpot } from "../memory/hot-spots.ts"
import { spotsForFiles } from "../memory/hot-spots.ts"
import { fileKind, type FileKind } from "../path/file-kind.ts"
import { reReview, type CommitPoint, type ReviewPoint } from "../queue/re-review.ts"

/** One open review request. */
export interface QueuePull {
  readonly repo: string
  readonly number: number
  readonly title: string
  readonly url: string
  readonly author: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly requested: "direct" | "team"
  readonly additions: number
  readonly deletions: number
  readonly changedFiles: number
  readonly ci: CiState
  readonly kinds: Record<FileKind, number>
  readonly reReview: ReturnType<typeof reReview>
  readonly hotSpots: readonly HotSpot[]
}

const KINDS: readonly FileKind[] = ["code", "test", "migration", "config", "generated", "lockfile", "docs"]

/**
 * Sums additions and deletions per kind. The key order matches the contract.
 */
function kindsOf(files: readonly FileRecord[]): Record<FileKind, number> {
  const counts: Record<FileKind, number> = { code: 0, test: 0, migration: 0, config: 0, generated: 0, lockfile: 0, docs: 0 }
  for (const file of files) counts[fileKind(file.path)] += file.additions + file.deletions
  return counts
}

/** Fields the queue row copies, plus the lists the derived fields are built from. */
interface QueueInput {
  readonly repo: string
  readonly number: number
  readonly title: string
  readonly url: string
  readonly author: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly requested: "direct" | "team"
  readonly additions: number
  readonly deletions: number
  readonly changedFiles: number
  readonly ci: CiState
  readonly files: readonly FileRecord[]
  readonly reviews: readonly ReviewPoint[]
  readonly commits: readonly CommitPoint[]
  readonly spots: readonly HotSpot[]
}

/**
 * The scalar fields. Kinds, re-review, and hot spots are computed separately.
 */
function queueIdentity(input: QueueInput): Omit<QueuePull, "kinds" | "reReview" | "hotSpots"> {
  return {
    repo: input.repo,
    number: input.number,
    title: input.title,
    url: input.url,
    author: input.author,
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
    requested: input.requested,
    additions: input.additions,
    deletions: input.deletions,
    changedFiles: input.changedFiles,
    ci: input.ci,
  }
}

/**
 * One queued pull request. Drafts are dropped by the caller before this runs.
 */
export function queuePull(input: QueueInput): QueuePull {
  return {
    ...queueIdentity(input),
    kinds: kindsOf(input.files),
    reReview: reReview(input.reviews, input.commits),
    hotSpots: spotsForFiles(input.spots, input.files.map((file) => file.path)),
  }
}

/**
 * The kind keys, so a test can see that none were dropped.
 */
export const QUEUE_KINDS: readonly FileKind[] = KINDS
