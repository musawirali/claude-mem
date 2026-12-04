import { LENS_VERSION } from "../constants.ts"
import type { ClassifierOutput } from "../model/classifier-output.ts"
import type { LensDocument } from "../model/lens-document.ts"
import { ruleStatus } from "./status.ts"
import { dropBriefOnlyRules } from "./brief-rules.ts"
import { applyMerges, applyRewords } from "./housekeeping.ts"
import { stripPrs } from "./strip.ts"
import { applyItems } from "./apply-items.ts"
import { reclaimRuleIds } from "./reclaim-ids.ts"

/** Used when apply has no scope map. Every new decision is repo-wide. */
const NO_SCOPE_MAP: ReadonlyMap<number, readonly string[]> = new Map()

/**
 * Merges one classifier output into a lens document.
 * Applying it again to the result yields an equal document: each PR's contribution is
 * replaced, and ids emptied by that replacement are reused.
 */
export const mergeLens = (
  document: LensDocument,
  output: ClassifierOutput,
  today: string,
  hashes: Readonly<Record<string, string>>,
  scopesByPr: ReadonlyMap<number, readonly string[]> = NO_SCOPE_MAP,
): LensDocument => {
  const floor = document.nextIds.rule
  const usable = dropBriefOnlyRules(output)
  const stripped = stripPrs(document, new Set(usable.prs.map((pr) => pr.pr)))
  const merged = applyMerges(stripped.document, usable.merges)
  const reworded = applyRewords(merged, usable.rewords)
  const withItems = applyItems(reworded, usable, stripped.freedDecisions, scopesByPr)
  return reclaimRuleIds(finish(withItems, today, hashes), floor)
}

/** Drops expired and empty entries, stamps the date, and records the PR hashes. */
const finish = (
  document: LensDocument,
  today: string,
  hashes: Readonly<Record<string, string>>,
): LensDocument => ({
  version: LENS_VERSION,
  repo: document.repo,
  updatedAt: today,
  rules: document.rules.filter((rule) => ruleStatus(rule, today) !== "delete"),
  decisions: document.decisions,
  tuning: document.tuning.filter((tuning) => tuning.evidence.length > 0),
  processed: { ...document.processed, ...hashes },
  nextIds: document.nextIds,
})
