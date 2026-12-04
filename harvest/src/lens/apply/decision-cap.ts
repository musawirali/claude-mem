import { DECISIONS_PER_PR } from "../constants.ts"
import { isDecision, type ClassifierItem } from "../model/classifier-output.ts"

/** Items kept for one PR, and how many decision items were past the cap. */
export interface LimitedItems {
  readonly items: readonly ClassifierItem[]
  readonly leftOut: number
}

/**
 * Keeps every non-decision, and the first {@link DECISIONS_PER_PR} decisions in reply order.
 */
export const limitDecisions = (items: readonly ClassifierItem[]): LimitedItems => {
  let keptDecisions = 0
  let leftOut = 0
  const kept: ClassifierItem[] = []
  for (const item of items) {
    if (!isDecision(item)) {
      kept.push(item)
      continue
    }
    if (keptDecisions >= DECISIONS_PER_PR) {
      leftOut += 1
      continue
    }
    keptDecisions += 1
    kept.push(item)
  }
  return { items: kept, leftOut }
}
