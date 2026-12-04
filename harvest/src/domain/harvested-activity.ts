import type { MyVerdict } from "./review-verdict.ts"
import type { ThreadStatus } from "./thread-status.ts"

/** One of my review submissions, ready to print. */
export interface VerdictView {
  readonly at: string
  readonly submittedAt: string
  readonly state: string
  readonly body: string
}

/** One comment line. `who` is the literal `me` or a login. */
export interface SpeechView {
  readonly who: string
  readonly at: string
  readonly createdAt: string
  readonly body: string
}

/** A thread I took part in, with bots already removed. */
export interface ThreadView {
  readonly id: string
  readonly path: string
  readonly line: number | null
  readonly isResolved: boolean
  readonly isOutdated: boolean
  readonly status: ThreadStatus
  readonly diffHunk: string | null
  readonly comments: readonly SpeechView[]
}

/** The part of a pull request the note is allowed to record. */
export interface HarvestedActivity {
  readonly verdict: MyVerdict
  readonly lastActivity: string
  readonly reviews: readonly VerdictView[]
  readonly threads: readonly ThreadView[]
  readonly issueComments: readonly SpeechView[]
}
