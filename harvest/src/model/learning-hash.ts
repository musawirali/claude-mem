import { createHash } from "node:crypto"
import type { HarvestedPr } from "./harvested-pr.ts"

/**
 * The learning input: my review state and body, every comment on my threads, and the thread flags.
 * File lists and pull-request state are left out so a merge does not look like a new review.
 */
function learningInput(doc: HarvestedPr): string {
  return JSON.stringify({
    reviews: doc.reviews.map((review) => ({ state: review.state, body: review.body })),
    threads: doc.threads.map((thread) => ({
      isResolved: thread.isResolved,
      isOutdated: thread.isOutdated,
      comments: thread.comments.map((comment) => ({ who: comment.who, body: comment.body })),
    })),
    issueComments: doc.issueComments.map((comment) => ({ who: comment.who, body: comment.body })),
  })
}

/**
 * sha256 of the learning input. The same comments always hash to the same hex string.
 */
export function learningHash(doc: HarvestedPr): string {
  return createHash("sha256").update(learningInput(doc)).digest("hex")
}
