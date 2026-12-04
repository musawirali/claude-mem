import { idNumber } from "../model/ids.ts"
import type { LensDocument } from "../model/lens-document.ts"

/**
 * Rolls `nextIds.rule` back to the first id this apply did not keep.
 * A new rule that age deletes in the same apply must not consume an id, or the next
 * apply of the same file would allocate a different one.
 */
export const reclaimRuleIds = (document: LensDocument, floor: number): LensDocument => ({
  ...document,
  nextIds: { ...document.nextIds, rule: nextRuleCounter(document, floor) },
})

/** One past the highest surviving id allocated at or above `floor`, and never below it. */
const nextRuleCounter = (document: LensDocument, floor: number): number => {
  let highest = floor - 1
  for (const rule of document.rules) {
    const number = idNumber(rule.id)
    if (number >= floor && number > highest) {
      highest = number
    }
  }
  const next = highest + 1
  return next < floor ? floor : next
}
