import { BRIEF_WEIGHT, DECAY_BASE, HALF_LIFE_DAYS, ORGANIC_WEIGHT } from "../constants.ts"
import { ageDays } from "../dates.ts"
import { compareIds } from "../model/ids.ts"
import type { Evidence, Rule } from "../model/lens-document.ts"

/**
 * Score of one rule. Conceded evidence adds nothing. Unknown counts like held.
 * Age is clamped at zero so a future evidence date cannot explode the exponent.
 */
export const scoreRule = (rule: Rule, today: string): number =>
  rule.evidence.reduce((sum, entry) => sum + scoreEvidence(entry, today), 0)

/** One evidence entry's contribution. */
const scoreEvidence = (entry: Evidence, today: string): number => {
  if (entry.outcome === "conceded") {
    return 0
  }
  const age = Math.max(0, ageDays(entry.date, today))
  const weight = entry.source === "organic" ? ORGANIC_WEIGHT : BRIEF_WEIGHT
  return Math.pow(DECAY_BASE, age / HALF_LIFE_DAYS) * weight
}

/**
 * Higher score first, then newer evidence, then lower id. Used for active rules and candidates.
 */
export const byScore = (today: string) => (left: Rule, right: Rule): number => {
  const scoreDelta = scoreRule(right, today) - scoreRule(left, today)
  if (scoreDelta !== 0) {
    return scoreDelta
  }
  const newestDelta = newest(right).localeCompare(newest(left))
  if (newestDelta !== 0) {
    return newestDelta
  }
  return compareIds(left.id, right.id)
}

/** Latest evidence date on a rule. */
const newest = (rule: Rule): string =>
  rule.evidence.reduce((latest, entry) => entry.date > latest ? entry.date : latest, "")
