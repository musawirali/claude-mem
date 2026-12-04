import type { Decision, LensDocument } from "../model/lens-document.ts"

/** A document with the batch PRs' contributions removed, plus the decisions that were removed. */
export interface Stripped {
  readonly document: LensDocument
  readonly freedDecisions: readonly Decision[]
}

/**
 * Removes every evidence entry and decision that came from these PRs.
 * Rules and tuning lines are kept even when they become empty, so a re-apply can reuse their ids.
 */
export const stripPrs = (document: LensDocument, prs: ReadonlySet<number>): Stripped => ({
  document: {
    ...document,
    rules: document.rules.map((rule) => ({
      ...rule,
      evidence: rule.evidence.filter((entry) => !prs.has(entry.pr)),
    })),
    tuning: document.tuning.map((tuning) => ({
      ...tuning,
      evidence: tuning.evidence.filter((entry) => !prs.has(entry.pr)),
    })),
    decisions: document.decisions.filter((decision) => !prs.has(decision.pr)),
  },
  freedDecisions: document.decisions.filter((decision) => prs.has(decision.pr)),
})
