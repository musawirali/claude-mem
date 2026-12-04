import { limitDecisions } from "./decision-cap.ts"
import { unionScopes } from "./scope-files.ts"
import type { ClassifierItem, ClassifierOutput } from "../model/classifier-output.ts"
import { isDecision, isExistingRule, isExistingTuning, isNewRule, isNewTuning } from "../model/classifier-output.ts"
import type { Decision, Evidence, LensDocument, NextIds, Tuning, TuningEvidence } from "../model/lens-document.ts"

/** A rule whose evidence array may be replaced while a batch is applied. */
interface MutableRule {
  id: string
  statement: string
  evidence: Evidence[]
}

/** A tuning line whose evidence array may be replaced while a batch is applied. */
interface MutableTuning {
  id: string
  kind: Tuning["kind"]
  statement: string
  evidence: TuningEvidence[]
}

/** Mutable working copy. The input document is never mutated. */
interface Draft {
  rules: MutableRule[]
  decisions: Decision[]
  tuning: MutableTuning[]
  nextIds: NextIds
  freed: Decision[]
  ruleKeys: Map<string, string>
  tuningKeys: Map<string, string>
}

/**
 * Adds every remaining item. Empty rules with the same statement are reused so a second
 * apply of the same file keeps the ids allocated the first time.
 */
export const applyItems = (
  document: LensDocument,
  output: ClassifierOutput,
  freed: readonly Decision[],
  scopesByPr: ReadonlyMap<number, readonly string[]>,
): LensDocument => {
  const draft = copyDraft(document, freed)
  for (const pr of output.prs) {
    for (const item of limitDecisions(pr.items).items) {
      addItem(draft, pr.pr, pr.date, item, scopesByPr)
    }
  }
  return { ...document, rules: draft.rules, decisions: draft.decisions, tuning: draft.tuning, nextIds: draft.nextIds }
}

/** Deep-enough copy that later pushes do not touch the caller's arrays. */
const copyDraft = (document: LensDocument, freed: readonly Decision[]): Draft => ({
  rules: document.rules.map((rule) => ({ ...rule, evidence: [...rule.evidence] })),
  decisions: [...document.decisions],
  tuning: document.tuning.map((tuning) => ({ ...tuning, evidence: [...tuning.evidence] })),
  nextIds: { ...document.nextIds },
  freed: [...freed],
  ruleKeys: new Map(),
  tuningKeys: new Map(),
})

/** Dispatches one item. */
const addItem = (
  draft: Draft,
  pr: number,
  date: string,
  item: ClassifierItem,
  scopesByPr: ReadonlyMap<number, readonly string[]>,
): void => {
  if (isExistingRule(item)) {
    addRuleEvidence(draft, item.ruleId, evidenceOf(pr, date, item.outcome, item.source))
    return
  }
  if (isNewRule(item)) {
    addNewRule(draft, item.newKey, item.statement, evidenceOf(pr, date, item.outcome, item.source))
    return
  }
  if (isDecision(item)) {
    addDecision(draft, pr, date, item.statement, item.replaces, scopesByPr)
    return
  }
  if (isExistingTuning(item)) {
    addTuningEvidence(draft, item.tuningId, tuningEvidence(pr, date, item.source))
    return
  }
  if (isNewTuning(item)) {
    addNewTuning(draft, item.newKey, item.kind, item.statement, tuningEvidence(pr, date, item.source))
  }
}

/** One rule evidence entry. */
const evidenceOf = (
  pr: number,
  date: string,
  outcome: Evidence["outcome"],
  source: Evidence["source"],
): Evidence => ({ pr, date, outcome, source })

/** Replaces any previous entry for this PR on the rule. A missing rule is ignored. */
const addRuleEvidence = (draft: Draft, id: string, evidence: Evidence): void => {
  const rule = draft.rules.find((entry) => entry.id === id)
  if (rule === undefined) {
    return
  }
  rule.evidence = [...rule.evidence.filter((entry) => entry.pr !== evidence.pr), evidence]
}

/**
 * First sight of a newKey reuses an emptied rule with the same statement, or allocates.
 * Later sights of that key in this batch add evidence to the rule already chosen.
 */
const addNewRule = (draft: Draft, key: string, statement: string, evidence: Evidence): void => {
  const known = draft.ruleKeys.get(key)
  if (known !== undefined) {
    addRuleEvidence(draft, known, evidence)
    return
  }
  const reusable = draft.rules.find((rule) => rule.evidence.length === 0 && rule.statement === statement)
  if (reusable !== undefined) {
    draft.ruleKeys.set(key, reusable.id)
    addRuleEvidence(draft, reusable.id, evidence)
    return
  }
  const id = `r-${draft.nextIds.rule}`
  draft.nextIds = { ...draft.nextIds, rule: draft.nextIds.rule + 1 }
  draft.rules.push({ id, statement, evidence: [evidence] })
  draft.ruleKeys.set(key, id)
}

/** Deletes the replaced decision, then reuses a freed id only when both the PR and the statement match. */
const addDecision = (
  draft: Draft,
  pr: number,
  date: string,
  statement: string,
  replaces: string | undefined,
  scopesByPr: ReadonlyMap<number, readonly string[]>,
): void => {
  const scopes = scopesForDecision(draft, pr, replaces, scopesByPr)
  if (replaces !== undefined) {
    draft.decisions = draft.decisions.filter((decision) => decision.id !== replaces)
    draft.freed = draft.freed.filter((decision) => decision.id !== replaces)
  }
  const index = draft.freed.findIndex((decision) => decision.pr === pr && decision.statement === statement)
  const reused = index < 0 ? undefined : draft.freed[index]
  const id = reused === undefined ? allocateDecision(draft) : reused.id
  if (index >= 0) {
    draft.freed = draft.freed.filter((_, at) => at !== index)
  }
  const kept = { id, statement, date, pr, scopes }
  draft.decisions = [...draft.decisions.filter((decision) => decision.id !== id), kept]
}

/** This pull request's scopes, unioned with the decision it replaces. */
const scopesForDecision = (
  draft: Draft,
  pr: number,
  replaces: string | undefined,
  scopesByPr: ReadonlyMap<number, readonly string[]>,
): readonly string[] => {
  const own = scopesByPr.get(pr) ?? []
  if (replaces === undefined) return own
  const previous = [...draft.decisions, ...draft.freed].find((decision) => decision.id === replaces)
  return unionScopes(own, previous?.scopes ?? [])
}

/** Allocates the next decision id. */
const allocateDecision = (draft: Draft): string => {
  const id = `d-${draft.nextIds.decision}`
  draft.nextIds = { ...draft.nextIds, decision: draft.nextIds.decision + 1 }
  return id
}

/** One tuning evidence entry. */
const tuningEvidence = (pr: number, date: string, source: TuningEvidence["source"]): TuningEvidence => ({
  pr,
  date,
  source,
})

/** Replaces any previous entry for this PR on the tuning line. */
const addTuningEvidence = (draft: Draft, id: string, evidence: TuningEvidence): void => {
  const tuning = draft.tuning.find((entry) => entry.id === id)
  if (tuning === undefined) {
    return
  }
  tuning.evidence = [...tuning.evidence.filter((entry) => entry.pr !== evidence.pr), evidence]
}

/**
 * First sight of a tuning newKey reuses an emptied line with the same kind and statement.
 */
const addNewTuning = (
  draft: Draft,
  key: string,
  kind: Tuning["kind"],
  statement: string,
  evidence: TuningEvidence,
): void => {
  const known = draft.tuningKeys.get(key)
  if (known !== undefined) {
    addTuningEvidence(draft, known, evidence)
    return
  }
  const reusable = draft.tuning.find((tuning) =>
    tuning.evidence.length === 0 && tuning.kind === kind && tuning.statement === statement
  )
  if (reusable !== undefined) {
    draft.tuningKeys.set(key, reusable.id)
    addTuningEvidence(draft, reusable.id, evidence)
    return
  }
  const id = `t-${draft.nextIds.tuning}`
  draft.nextIds = { ...draft.nextIds, tuning: draft.nextIds.tuning + 1 }
  draft.tuning.push({ id, kind, statement, evidence: [evidence] })
  draft.tuningKeys.set(key, id)
}
