/** The one-word thread state the note prints. */
export type ThreadStatus = "resolved" | "outdated" | "open"

/**
 * Picks the thread label. Outdated wins: the line moved, so the resolution is about an old diff.
 */
export function threadStatus(thread: {
  readonly isResolved: boolean
  readonly isOutdated: boolean
}): ThreadStatus {
  if (thread.isOutdated) return "outdated"
  if (thread.isResolved) return "resolved"
  return "open"
}
