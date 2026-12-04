import { GHOST_LOGIN } from "../constants.ts"
import type { CommentRecord, PullRequestRecord, ReviewRecord, ThreadRecord } from "../domain/pull-request-record.ts"
import type { HarvestedActivity, SpeechView, ThreadView, VerdictView } from "../domain/harvested-activity.ts"
import { isReviewVerdict, type MyVerdict } from "../domain/review-verdict.ts"
import { threadStatus } from "../domain/thread-status.ts"
import { isBot } from "../github/is-bot.ts"
import { isMe } from "../github/is-me.ts"
import { utcDay } from "../note/utc-day.ts"
import { compareText } from "../sort/compare-text.ts"

/**
 * Timestamp used to order a review. Pending reviews may not have `submittedAt`.
 */
function reviewTime(review: ReviewRecord): string {
  return review.submittedAt ?? review.createdAt
}

/**
 * A comment line. Mine are written as the literal `me`.
 */
function speech(comment: CommentRecord, login: string): SpeechView | null {
  const at = utcDay(comment.createdAt)
  if (at === null) return null
  const who = isMe(comment.author, login) ? "me" : (comment.author?.login ?? GHOST_LOGIN)
  return { who, at, createdAt: comment.createdAt, body: comment.body }
}

/**
 * My reviews, oldest first. Bot reviews are dropped even if the login matches the ignore list.
 */
function myReviews(pr: PullRequestRecord, login: string, ignore: ReadonlySet<string>): readonly VerdictView[] {
  const mine = pr.reviews.filter((review) => isMe(review.author, login) && !isBot(review.author, ignore))
  const sorted = [...mine].sort((left, right) => compareText(reviewTime(left), reviewTime(right)) || compareText(left.url, right.url))
  return sorted.flatMap((review) => {
    const at = utcDay(reviewTime(review))
    return at === null ? [] : [{ at, submittedAt: reviewTime(review), state: review.state, body: review.body }]
  })
}

/**
 * The latest review sets the verdict. Dismissed or pending reviews become `NONE`.
 */
function verdictOf(reviews: readonly VerdictView[]): MyVerdict {
  const latest = reviews[reviews.length - 1]
  if (latest === undefined || !isReviewVerdict(latest.state)) return "NONE"
  return latest.state
}

/**
 * First non-empty hunk in the thread. Later replies often repeat it.
 */
function firstHunk(comments: readonly CommentRecord[]): string | null {
  for (const comment of comments) {
    if (comment.diffHunk !== null && comment.diffHunk.length > 0) return comment.diffHunk
  }
  return null
}

/**
 * Keeps a thread only when I wrote in it, then drops bot replies.
 */
function myThread(thread: ThreadRecord, login: string, ignore: ReadonlySet<string>): ThreadView | null {
  const joined = thread.comments.some((comment) => isMe(comment.author, login) && !isBot(comment.author, ignore))
  if (!joined) return null
  const humans = thread.comments.filter((comment) => !isBot(comment.author, ignore))
  const sorted = [...humans].sort((left, right) => compareText(left.createdAt, right.createdAt) || compareText(left.url, right.url))
  const comments = sorted.flatMap((comment) => {
    const line = speech(comment, login)
    return line === null ? [] : [line]
  })
  if (comments.length === 0) return null
  const line = thread.line ?? thread.originalLine
  return {
    id: thread.id,
    path: thread.path,
    line,
    isResolved: thread.isResolved,
    isOutdated: thread.isOutdated,
    status: threadStatus(thread),
    diffHunk: firstHunk(humans),
    comments,
  }
}

/**
 * Threads I joined, ordered by path, line, then id.
 */
function myThreads(pr: PullRequestRecord, login: string, ignore: ReadonlySet<string>): readonly ThreadView[] {
  const threads = pr.threads.flatMap((thread) => {
    const view = myThread(thread, login, ignore)
    return view === null ? [] : [view]
  })
  return [...threads].sort((left, right) => {
    const byPath = compareText(left.path, right.path)
    if (byPath !== 0) return byPath
    const leftLine = left.line ?? Number.MAX_SAFE_INTEGER
    const rightLine = right.line ?? Number.MAX_SAFE_INTEGER
    if (leftLine !== rightLine) return leftLine - rightLine
    return compareText(left.id, right.id)
  })
}

/**
 * Conversation comments I wrote, oldest first.
 */
function myIssueComments(pr: PullRequestRecord, login: string, ignore: ReadonlySet<string>): readonly SpeechView[] {
  const mine = pr.issueComments.filter((comment) => isMe(comment.author, login) && !isBot(comment.author, ignore))
  const sorted = [...mine].sort((left, right) => compareText(left.createdAt, right.createdAt) || compareText(left.url, right.url))
  return sorted.flatMap((comment) => {
    const line = speech(comment, login)
    return line === null ? [] : [line]
  })
}

/**
 * Latest UTC day among the pieces the note will show.
 */
function lastActivity(reviews: readonly VerdictView[], threads: readonly ThreadView[], comments: readonly SpeechView[]): string | null {
  const days = [
    ...reviews.map((review) => review.at),
    ...threads.flatMap((thread) => thread.comments.filter((comment) => comment.who === "me").map((comment) => comment.at)),
    ...comments.map((comment) => comment.at),
  ]
  const sorted = [...days].sort(compareText)
  return sorted[sorted.length - 1] ?? null
}

/**
 * The note's contents for this PR, or null when I left nothing after bot filtering.
 */
export function selectActivity(pr: PullRequestRecord, login: string, ignore: ReadonlySet<string>): HarvestedActivity | null {
  const reviews = myReviews(pr, login, ignore)
  const threads = myThreads(pr, login, ignore)
  const issueComments = myIssueComments(pr, login, ignore)
  const latest = lastActivity(reviews, threads, issueComments)
  if (reviews.length === 0 && threads.length === 0 && issueComments.length === 0) return null
  if (latest === null) return null
  return { verdict: verdictOf(reviews), lastActivity: latest, reviews, threads, issueComments }
}
