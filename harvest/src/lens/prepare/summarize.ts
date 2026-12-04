import { compareIds } from "../model/ids.ts"
import { distinctCount } from "../model/evidence-stats.ts"
import type { BatchLens } from "../model/batch-input.ts"
import type { LensDocument } from "../model/lens-document.ts"
import { ruleStatus } from "../apply/status.ts"

/**
 * The lens summary inside a batch input. Rules `ruleStatus` would delete are omitted
 * so the classifier does not cite an id apply is about to drop. Tuning below its
 * display threshold is still included, so an id can be reused.
 */
export const summarizeLens = (document: LensDocument, today: string): BatchLens => ({
  rules: [...document.rules].sort(byId).flatMap((rule) => summaryRule(rule, today)),
  decisions: [...document.decisions].sort(byId).map((decision) => ({
    id: decision.id,
    statement: decision.statement,
    date: decision.date,
  })),
  tuning: [...document.tuning].sort(byId).map((tuning) => ({
    id: tuning.id,
    kind: tuning.kind,
    statement: tuning.statement,
  })),
})

/** One rule summary, or nothing when the rule would be deleted today. */
const summaryRule = (rule: LensDocument["rules"][number], today: string) => {
  const status = ruleStatus(rule, today)
  if (status === "delete") {
    return []
  }
  return [{ id: rule.id, statement: rule.statement, status, prs: distinctCount(rule.evidence) }]
}

/** Id order for a stable summary. */
const byId = (
  left: { readonly id: string },
  right: { readonly id: string },
): number => compareIds(left.id, right.id)
