import { ageDays } from "../dates.ts"
import { MIN_CONCEDED_PRS, MIN_DISTINCT_PRS_ACTIVE, WEAKENED_DELETE_AFTER_DAYS } from "../constants.ts"
import { countOutcome, distinctCount, newestDate } from "../model/evidence-stats.ts"
import type { Rule } from "../model/lens-document.ts"

/** Status of a rule, including the sentinel for "drop it from the document". */
export type RuleStatus = "active" | "candidate" | "weakened" | "delete"

/**
 * Status of one rule on `today`.
 * Weakened only when two or more PRs were conceded and they outnumber held PRs.
 * Age never weakens a rule and never deletes a candidate. A weakened rule whose
 * newest evidence is over 180 days old is deleted, as is a rule with no evidence.
 */
export const ruleStatus = (rule: Rule, today: string): RuleStatus => {
  const count = distinctCount(rule.evidence)
  if (count === 0) {
    return "delete"
  }
  if (!isWeakened(rule)) {
    return count >= MIN_DISTINCT_PRS_ACTIVE ? "active" : "candidate"
  }
  const age = ageDays(newestDate(rule.evidence), today)
  return age > WEAKENED_DELETE_AFTER_DAYS ? "delete" : "weakened"
}

/** True when concessions weaken the rule. Age is not a reason. */
const isWeakened = (rule: Rule): boolean => {
  const conceded = countOutcome(rule.evidence, "conceded")
  const held = countOutcome(rule.evidence, "held")
  return conceded >= MIN_CONCEDED_PRS && conceded > held
}
