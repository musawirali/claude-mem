/** A finished review state that can become `my_verdict`. */
export type ReviewVerdict = "APPROVED" | "CHANGES_REQUESTED" | "COMMENTED"

/** Frontmatter verdict. `NONE` means the latest review was not one of the three. */
export type MyVerdict = ReviewVerdict | "NONE"

/**
 * Narrows a GitHub review state to a verdict the frontmatter can store.
 */
export function isReviewVerdict(state: string): state is ReviewVerdict {
  return state === "APPROVED" || state === "CHANGES_REQUESTED" || state === "COMMENTED"
}
