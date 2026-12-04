import { compareText } from "../sort/compare-text.ts"

/** A note write, or null when the pull request was skipped. */
export interface WriteResult {
  readonly relativePath: string
  readonly changed: boolean
}

/** Counts for the stdout summary. Changed paths are sorted. */
export interface SummaryCounts {
  readonly changed: readonly string[]
  readonly unchanged: number
  readonly skipped: number
}

/**
 * Splits write results into changed paths, unchanged notes, and skips.
 */
export function summaryCounts(writes: readonly (WriteResult | null)[]): SummaryCounts {
  const changed: string[] = []
  let unchanged = 0
  let skipped = 0
  for (const item of writes) {
    if (item === null) {
      skipped += 1
      continue
    }
    if (item.changed) changed.push(item.relativePath)
    else unchanged += 1
  }
  changed.sort(compareText)
  return { changed, unchanged, skipped }
}
