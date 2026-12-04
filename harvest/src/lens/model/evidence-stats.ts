import type { Evidence } from "./lens-document.ts"

/** An evidence outcome. Taken from the evidence schema so the two cannot diverge. */
type OutcomeName = Evidence["outcome"]

/** How many distinct PRs appear in the evidence. */
export const distinctCount = (evidence: readonly Evidence[]): number =>
  new Set(evidence.map((entry) => entry.pr)).size

/** How many distinct PRs have this outcome. */
export const countOutcome = (evidence: readonly Evidence[], outcome: OutcomeName): number => {
  const prs = new Set<number>()
  for (const entry of evidence) {
    if (entry.outcome === outcome) {
      prs.add(entry.pr)
    }
  }
  return prs.size
}

/** The latest evidence date, or an empty string when there is no evidence. */
export const newestDate = (evidence: readonly { readonly date: string }[]): string => {
  let newest = ""
  for (const entry of evidence) {
    if (entry.date > newest) {
      newest = entry.date
    }
  }
  return newest
}

/**
 * Up to `limit` distinct PRs, newest date first. The same date breaks ties toward the higher PR number.
 */
export const newestPrs = (
  evidence: readonly { readonly pr: number; readonly date: string }[],
  limit: number,
): readonly number[] => {
  const sorted = [...evidence].sort(byNewest)
  const seen = new Set<number>()
  const picked: number[] = []
  for (const entry of sorted) {
    if (seen.has(entry.pr)) {
      continue
    }
    seen.add(entry.pr)
    picked.push(entry.pr)
    if (picked.length === limit) {
      break
    }
  }
  return picked
}

/** Newest date first, then higher PR number. */
const byNewest = (
  left: { readonly pr: number; readonly date: string },
  right: { readonly pr: number; readonly date: string },
): number => right.date.localeCompare(left.date) || right.pr - left.pr
