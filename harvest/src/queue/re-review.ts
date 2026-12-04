import { isReviewVerdict } from "../domain/review-verdict.ts"

/** One of my reviews, with the commit it was left on. */
export interface ReviewPoint {
  readonly state: string
  readonly submittedAt: string
  readonly commitOid: string | null
}

/** One commit on the pull request, oldest first after sorting. */
export interface CommitPoint {
  readonly oid: string
  readonly date: string
}

/** Set when I have already submitted a review. */
export interface ReReview {
  readonly myLastVerdict: string
  readonly at: string
  readonly commitsSince: number
}

/**
 * Counts commits strictly after my last reviewed commit.
 * When that commit is not in the list, commits dated after the review count instead.
 */
function commitsAfter(review: ReviewPoint, commits: readonly CommitPoint[]): number {
  const ordered = [...commits].sort((left, right) => (left.date < right.date ? -1 : left.date > right.date ? 1 : 0))
  if (review.commitOid !== null) {
    const index = ordered.findIndex((commit) => commit.oid === review.commitOid)
    if (index >= 0) return ordered.length - index - 1
  }
  return ordered.filter((commit) => commit.date > review.submittedAt).length
}

/**
 * My latest submitted verdict and how many commits landed after it. Pending reviews do not count.
 */
export function reReview(reviews: readonly ReviewPoint[], commits: readonly CommitPoint[]): ReReview | null {
  const submitted = reviews.filter((review) => review.submittedAt.length > 0 && isReviewVerdict(review.state))
  const latest = [...submitted].sort((left, right) => (left.submittedAt < right.submittedAt ? -1 : left.submittedAt > right.submittedAt ? 1 : 0)).at(-1)
  if (latest === undefined) return null
  return { myLastVerdict: latest.state, at: latest.submittedAt, commitsSince: commitsAfter(latest, commits) }
}
