import type { Evidence } from "../model/lens-document.ts"
import type { LensDocument } from "../model/lens-document.ts"
import type { MergeInstruction, RewordInstruction } from "../model/classifier-output.ts"

/**
 * Moves evidence from the dropped rules onto the kept rule, sets the merged statement,
 * and deletes the dropped rules. A drop id that is already gone is skipped.
 * Evidence already on the kept rule wins when both rules cite the same PR.
 */
export const applyMerges = (
  document: LensDocument,
  merges: readonly MergeInstruction[],
): LensDocument => merges.reduce(applyOneMerge, document)

/** Applies one merge. A missing keep is left untouched; validation rejects that case. */
const applyOneMerge = (document: LensDocument, merge: MergeInstruction): LensDocument => {
  const keep = document.rules.find((rule) => rule.id === merge.keep)
  if (keep === undefined) {
    return document
  }
  const evidence = merge.drop.reduce(
    (current, id) => absorb(current, document.rules.find((rule) => rule.id === id)?.evidence ?? []),
    keep.evidence,
  )
  const rules = document.rules
    .filter((rule) => rule.id !== keep.id && !merge.drop.includes(rule.id))
    .concat([{ ...keep, statement: merge.statement, evidence }])
  return { ...document, rules }
}

/** Appends evidence whose PR is not already present. */
const absorb = (keep: readonly Evidence[], extra: readonly Evidence[]): readonly Evidence[] => {
  const seen = new Set(keep.map((entry) => entry.pr))
  return [...keep, ...extra.filter((entry) => !seen.has(entry.pr))]
}

/**
 * Replaces statements. Applied after merges, but validation rejects a reword that also has a merge
 * statement, so the two never disagree.
 */
export const applyRewords = (
  document: LensDocument,
  rewords: readonly RewordInstruction[],
): LensDocument => ({
  ...document,
  rules: document.rules.map((rule) => reworded(rule, rewords)),
})

/** Returns the rule with its reword applied, or the same rule. */
const reworded = (
  rule: LensDocument["rules"][number],
  rewords: readonly RewordInstruction[],
): LensDocument["rules"][number] => {
  const reword = rewords.find((item) => item.ruleId === rule.id)
  return reword === undefined ? rule : { ...rule, statement: reword.statement }
}
