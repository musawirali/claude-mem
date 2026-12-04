import type { ClassifierItem, ClassifierOutput } from "../model/classifier-output.ts"
import { isDecision, isExistingRule, isExistingTuning, isNewRule, isNewTuning } from "../model/classifier-output.ts"
import type { BatchInput, BatchLens } from "../model/batch-input.ts"
import type { LensDocument } from "../model/lens-document.ts"

/**
 * Cross-checks a decoded classifier file against the batch input and the current lens.
 * Returns a reason string when the file must be rejected, otherwise undefined.
 *
 * A `replaces` or merge-drop id that is missing from the document is accepted only when
 * that id was in this batch's `lens` section. The classifier was shown those ids, and a
 * second apply of the same file must still succeed after the first apply deleted them.
 * An id the classifier was never shown is rejected even when its number is below `nextIds`.
 */
export const rejectionReason = (
  document: LensDocument,
  input: BatchInput,
  output: ClassifierOutput,
): string | undefined =>
  repoReason(document, input, output)
  ?? prSetReason(input, output)
  ?? itemReason(document, input, output)
  ?? rewordReason(document, output)
  ?? mergeReason(document, input.lens, output)

/** The output, the input, and the stored lens must all name the same repo. */
const repoReason = (
  document: LensDocument,
  input: BatchInput,
  output: ClassifierOutput,
): string | undefined => {
  if (output.repo !== input.repo) {
    return `output repo ${output.repo} does not match batch repo ${input.repo}`
  }
  if (document.repo !== input.repo) {
    return `lens repo ${document.repo} does not match batch repo ${input.repo}`
  }
  return undefined
}

/** Every input PR appears once, and the output adds none. */
const prSetReason = (input: BatchInput, output: ClassifierOutput): string | undefined => {
  const expected = new Set(input.prs.map((pr) => pr.pr))
  const seen = new Set<number>()
  for (const pr of output.prs) {
    if (seen.has(pr.pr)) {
      return `duplicate pr ${pr.pr} in classifier output`
    }
    seen.add(pr.pr)
    if (!expected.has(pr.pr)) {
      return `unknown pr ${pr.pr}`
    }
    const source = input.prs.find((entry) => entry.pr === pr.pr)
    if (source !== undefined && source.lastActivity !== pr.date) {
      return `pr ${pr.pr} date ${pr.date} does not match lastActivity ${source.lastActivity}`
    }
  }
  for (const pr of expected) {
    if (!seen.has(pr)) {
      return `missing pr ${pr}`
    }
  }
  return undefined
}

/** Item-level checks: ids exist, new keys agree, and an inferred skip or style is rejected. */
const itemReason = (
  document: LensDocument,
  input: BatchInput,
  output: ClassifierOutput,
): string | undefined => {
  const dropped = droppedRuleIds(output)
  for (const pr of output.prs) {
    const reason = onePrReason(document, input.lens, pr.pr, pr.items, dropped)
    if (reason !== undefined) {
      return reason
    }
  }
  return newKeyReason(output) ?? tuningKeyReason(output)
}

/** Checks one PR's items against the lens and the merges in this same file. */
const onePrReason = (
  document: LensDocument,
  lens: BatchLens,
  pr: number,
  items: readonly ClassifierItem[],
  dropped: ReadonlySet<string>,
): string | undefined => {
  const seen = new Set<string>()
  for (const item of items) {
    const identity = itemIdentity(item)
    if (seen.has(identity)) {
      return `duplicate ${identity} on pr ${pr}`
    }
    seen.add(identity)
    const reason = oneItemReason(document, lens, item, dropped)
    if (reason !== undefined) {
      return reason
    }
  }
  return undefined
}

/** A stable identity so two items for the same rule or tuning on one PR are duplicates. */
const itemIdentity = (item: ClassifierItem): string => {
  if (isExistingRule(item)) {
    return `rule:${item.ruleId}`
  }
  if (isNewRule(item)) {
    return `new-rule:${item.newKey}`
  }
  if (isDecision(item)) {
    return `decision:${item.statement}`
  }
  if (isExistingTuning(item)) {
    return `tuning:${item.tuningId}`
  }
  return `new-tuning:${item.newKey}`
}

/** One item's id and skip checks. */
const oneItemReason = (
  document: LensDocument,
  lens: BatchLens,
  item: ClassifierItem,
  dropped: ReadonlySet<string>,
): string | undefined => {
  if (isExistingRule(item)) {
    return ruleItemReason(document, item.ruleId, dropped)
  }
  if (isExistingTuning(item)) {
    return tuningItemReason(document, item.tuningId, item.source)
  }
  if (isNewTuning(item)) {
    return inferredKindReason(item.kind, item.source)
  }
  if (isDecision(item) && item.replaces !== undefined) {
    return knownDecision(document, lens, item.replaces)
  }
  return undefined
}

/** An existing rule id must still be in the lens and must not be dropped by this file. */
const ruleItemReason = (
  document: LensDocument,
  ruleId: string,
  dropped: ReadonlySet<string>,
): string | undefined => {
  if (dropped.has(ruleId)) {
    return `rule item cites ${ruleId}, which this file drops`
  }
  return document.rules.some((rule) => rule.id === ruleId) ? undefined : `unknown ruleId ${ruleId}`
}

/** An existing tuning id must exist. Inferred evidence on a skip or style line is rejected. */
const tuningItemReason = (
  document: LensDocument,
  tuningId: string,
  source: "feedback" | "inferred",
): string | undefined => {
  const tuning = document.tuning.find((entry) => entry.id === tuningId)
  if (tuning === undefined) {
    return `unknown tuningId ${tuningId}`
  }
  return inferredKindReason(tuning.kind, source)
}

/** Skip and style exist only when the engineer said them. */
const inferredKindReason = (
  kind: "look-for" | "skip" | "style",
  source: "feedback" | "inferred",
): string | undefined =>
  (kind === "skip" || kind === "style") && source === "inferred" ? `inferred ${kind}` : undefined

/**
 * A decision id is known when the document still has it, or when this batch's lens
 * section showed it. The second case is what makes re-applying the same file succeed.
 */
const knownDecision = (document: LensDocument, lens: BatchLens, id: string): string | undefined => {
  if (document.decisions.some((decision) => decision.id === id)) {
    return undefined
  }
  return lens.decisions.some((decision) => decision.id === id) ? undefined : `unknown replaces ${id}`
}

/** The same newKey must carry one statement, and two keys must not share a statement. */
const newKeyReason = (output: ClassifierOutput): string | undefined => {
  const statements = new Map<string, string>()
  const owners = new Map<string, string>()
  for (const pr of output.prs) {
    for (const item of pr.items) {
      if (!isNewRule(item)) {
        continue
      }
      const reason = oneNewKey(statements, owners, item.newKey, item.statement)
      if (reason !== undefined) {
        return reason
      }
    }
  }
  return undefined
}

/** Records one new rule key, or explains why it disagrees with another key. */
const oneNewKey = (
  statements: Map<string, string>,
  owners: Map<string, string>,
  key: string,
  statement: string,
): string | undefined => {
  const previous = statements.get(key)
  if (previous !== undefined && previous !== statement) {
    return `newKey ${key} has two statements`
  }
  const owner = owners.get(statement)
  if (owner !== undefined && owner !== key) {
    return `newKey ${key} repeats the statement of ${owner}`
  }
  statements.set(key, statement)
  owners.set(statement, key)
  return undefined
}

/** The same tuning newKey must carry one kind and one statement, and not share that pair. */
const tuningKeyReason = (output: ClassifierOutput): string | undefined => {
  const seen = new Map<string, string>()
  const owners = new Map<string, string>()
  for (const pr of output.prs) {
    for (const item of pr.items) {
      if (!isNewTuning(item)) {
        continue
      }
      const reason = oneTuningKey(seen, owners, item.newKey, `${item.kind}\n${item.statement}`)
      if (reason !== undefined) {
        return reason
      }
    }
  }
  return undefined
}

/** Records one tuning key, or explains why it repeats another key's kind and statement. */
const oneTuningKey = (
  seen: Map<string, string>,
  owners: Map<string, string>,
  key: string,
  signature: string,
): string | undefined => {
  const previous = seen.get(key)
  if (previous !== undefined && previous !== signature) {
    return `tuning newKey ${key} disagrees with itself`
  }
  const owner = owners.get(signature)
  if (owner !== undefined && owner !== key) {
    return `tuning newKey ${key} repeats ${owner}`
  }
  seen.set(key, signature)
  owners.set(signature, key)
  return undefined
}

/** Rewords must name a live rule, and must not also be given a merge statement. */
const rewordReason = (document: LensDocument, output: ClassifierOutput): string | undefined => {
  const keeps = new Set(output.merges.map((merge) => merge.keep))
  const seen = new Set<string>()
  for (const reword of output.rewords) {
    if (seen.has(reword.ruleId)) {
      return `duplicate reword ${reword.ruleId}`
    }
    seen.add(reword.ruleId)
    if (keeps.has(reword.ruleId) || droppedRuleIds(output).has(reword.ruleId)) {
      return `reword ${reword.ruleId} conflicts with a merge`
    }
    if (!document.rules.some((rule) => rule.id === reword.ruleId)) {
      return `unknown reword ${reword.ruleId}`
    }
  }
  return undefined
}

/** Merges must keep a live rule and drop known rules that no other merge cites. */
const mergeReason = (
  document: LensDocument,
  lens: BatchLens,
  output: ClassifierOutput,
): string | undefined => {
  const keeps = new Set<string>()
  const drops = new Set<string>()
  for (const merge of output.merges) {
    const reason = oneMergeReason(document, lens, merge.keep, merge.drop, keeps, drops)
    if (reason !== undefined) {
      return reason
    }
  }
  return undefined
}

/** One merge instruction. A keep that another merge drops is rejected. */
const oneMergeReason = (
  document: LensDocument,
  lens: BatchLens,
  keep: string,
  drop: readonly string[],
  keeps: Set<string>,
  drops: Set<string>,
): string | undefined => {
  if (keeps.has(keep)) {
    return `duplicate merge keep ${keep}`
  }
  if (drops.has(keep)) {
    return `merge keep ${keep} is also dropped`
  }
  keeps.add(keep)
  if (!document.rules.some((rule) => rule.id === keep)) {
    return `unknown merge keep ${keep}`
  }
  for (const id of drop) {
    const reason = oneDropReason(document, lens, keep, id, keeps, drops)
    if (reason !== undefined) {
      return reason
    }
  }
  return undefined
}

/**
 * One dropped id. A missing id is accepted only when this batch's lens section listed it.
 */
const oneDropReason = (
  document: LensDocument,
  lens: BatchLens,
  keep: string,
  id: string,
  keeps: ReadonlySet<string>,
  drops: Set<string>,
): string | undefined => {
  if (id === keep) {
    return `merge drops its own keep ${keep}`
  }
  if (drops.has(id)) {
    return `duplicate merge drop ${id}`
  }
  if (keeps.has(id)) {
    return `merge drop ${id} is also kept`
  }
  drops.add(id)
  if (document.rules.some((rule) => rule.id === id)) {
    return undefined
  }
  return lens.rules.some((rule) => rule.id === id) ? undefined : `unknown merge drop ${id}`
}

/** Rule ids this file's merges delete. */
const droppedRuleIds = (output: ClassifierOutput): ReadonlySet<string> => {
  const ids = new Set<string>()
  for (const merge of output.merges) {
    for (const id of merge.drop) {
      ids.add(id)
    }
  }
  return ids
}
