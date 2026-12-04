import { prettyJson } from "../canonical-json.ts"
import { compareIds } from "../model/ids.ts"
import type { LensDocument } from "../model/lens-document.ts"
import { sortRules, sortTuning } from "./sort-document.ts"

/**
 * Encodes a lens document with a fixed key order and stable arrays, plus a trailing newline.
 * Two equal documents therefore produce identical bytes.
 */
export const encodeLens = (document: LensDocument): string => prettyJson(orderLens(document))

/** Rebuilds the document in the contract's field order. */
const orderLens = (document: LensDocument) => ({
  version: document.version,
  repo: document.repo,
  updatedAt: document.updatedAt,
  rules: sortRules(document.rules).map(orderRule),
  decisions: [...document.decisions].sort((left, right) => compareIds(left.id, right.id)).map(orderDecision),
  tuning: sortTuning(document.tuning).map(orderTuning),
  processed: orderProcessed(document.processed),
  nextIds: {
    rule: document.nextIds.rule,
    decision: document.nextIds.decision,
    tuning: document.nextIds.tuning,
  },
})

/** One rule in contract field order. */
const orderRule = (rule: LensDocument["rules"][number]) => ({
  id: rule.id,
  statement: rule.statement,
  evidence: rule.evidence.map((entry) => ({
    pr: entry.pr,
    date: entry.date,
    outcome: entry.outcome,
    source: entry.source,
  })),
})

/** One decision in contract field order. */
const orderDecision = (decision: LensDocument["decisions"][number]) => ({
  id: decision.id,
  statement: decision.statement,
  date: decision.date,
  pr: decision.pr,
  scopes: decision.scopes ?? [],
})

/** One tuning line in contract field order. */
const orderTuning = (tuning: LensDocument["tuning"][number]) => ({
  id: tuning.id,
  kind: tuning.kind,
  statement: tuning.statement,
  evidence: tuning.evidence.map((entry) => ({
    pr: entry.pr,
    date: entry.date,
    source: entry.source,
  })),
})

/** Processed hashes with numeric PR keys ascending. */
const orderProcessed = (processed: LensDocument["processed"]): { readonly [key: string]: string } => {
  const ordered: { [key: string]: string } = {}
  const keys = Object.keys(processed).sort(compareProcessedKeys)
  for (const key of keys) {
    const value = processed[key]
    if (value !== undefined) {
      ordered[key] = value
    }
  }
  return ordered
}

/** Numeric PR order, with a lexical fallback for anything that is not a number. */
const compareProcessedKeys = (left: string, right: string): number => {
  const delta = Number(left) - Number(right)
  return delta !== 0 ? delta : left.localeCompare(right)
}
