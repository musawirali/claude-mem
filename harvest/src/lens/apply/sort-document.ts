import type { Evidence, Rule, Tuning, TuningEvidence } from "../model/lens-document.ts"
import { compareIds } from "../model/ids.ts"

/** Evidence ordered so two applies of the same items encode the same bytes. */
export const sortEvidence = (evidence: readonly Evidence[]): Evidence[] =>
  [...evidence].sort(compareEvidence)

/** Tuning evidence in the same stable order, without an outcome field. */
export const sortTuningEvidence = (evidence: readonly TuningEvidence[]): TuningEvidence[] =>
  [...evidence].sort(compareTuningEvidence)

/** Rules ordered by id. */
export const sortRules = (rules: readonly Rule[]): Rule[] =>
  [...rules].sort((left, right) => compareIds(left.id, right.id)).map(sortRuleEvidence)

/** Tuning lines ordered by id. */
export const sortTuning = (tuning: readonly Tuning[]): Tuning[] =>
  [...tuning].sort((left, right) => compareIds(left.id, right.id)).map(sortOneTuning)

/** Puts a rule's evidence into stable order. */
const sortRuleEvidence = (rule: Rule): Rule => ({ ...rule, evidence: sortEvidence(rule.evidence) })

/** Puts a tuning line's evidence into stable order. */
const sortOneTuning = (tuning: Tuning): Tuning => ({
  ...tuning,
  evidence: sortTuningEvidence(tuning.evidence),
})

/** PR, then date, then outcome, then source. */
const compareEvidence = (left: Evidence, right: Evidence): number =>
  left.pr - right.pr
  || left.date.localeCompare(right.date)
  || left.outcome.localeCompare(right.outcome)
  || left.source.localeCompare(right.source)

/** PR, then date, then source. */
const compareTuningEvidence = (left: TuningEvidence, right: TuningEvidence): number =>
  left.pr - right.pr || left.date.localeCompare(right.date) || left.source.localeCompare(right.source)
