import { FILE_DECISION_LIMIT, FILE_RULE_LIMIT } from "../constants.ts"
import { sameProject } from "../identity/project-key.ts"
import { ruleStatus } from "../lens/apply/status.ts"
import type { LensDocument, Rule } from "../lens/model/lens-document.ts"
import type { HarvestedPr } from "../model/harvested-pr.ts"
import { relatedScore } from "./related-score.ts"
import type { FileDecision, FileRule } from "./context-fields.ts"

/** How one rule overlaps the pull request being briefed. */
interface Overlap {
  readonly score: number
  readonly prs: number
  readonly last: string
}

/** No pull-request scopes. A scope mismatch is not applied. */
const NO_PR_SCOPES: readonly string[] = []

/**
 * Rules and decisions that overlap this pull request.
 * `prScopes` already has `""` removed. It may be empty when no scope map exists.
 */
export function fileLens(
  document: LensDocument | null,
  docs: readonly HarvestedPr[],
  currentFiles: readonly string[],
  owner: string,
  repo: string,
  today: string,
  prScopes: readonly string[] = NO_PR_SCOPES,
): { readonly fileRules: readonly FileRule[]; readonly fileDecisions: readonly FileDecision[] } {
  if (document === null) return { fileRules: [], fileDecisions: [] }
  const files = filesByPr(docs, owner, repo)
  const rules = matchingRules(document, files, currentFiles, today)
  return { fileRules: rules, fileDecisions: matchingDecisions(document, files, currentFiles, prScopes) }
}

/**
 * File lists from harvested pull requests in this project.
 */
function filesByPr(docs: readonly HarvestedPr[], owner: string, repo: string): ReadonlyMap<number, readonly string[]> {
  const files = new Map<number, readonly string[]>()
  for (const doc of docs) {
    if (!sameProject(doc.owner, doc.repo, owner, repo)) continue
    files.set(doc.number, (doc.files ?? []).map((file) => file.path))
  }
  return files
}

/**
 * Rules with a positive overlap, highest score first, then more evidence pull requests.
 */
function matchingRules(
  document: LensDocument,
  files: ReadonlyMap<number, readonly string[]>,
  currentFiles: readonly string[],
  today: string,
): readonly FileRule[] {
  const ranked = document.rules.flatMap((rule) => ruleRow(rule, files, currentFiles, today))
  ranked.sort((left, right) => right.score - left.score || right.prs - left.prs || (left.id < right.id ? -1 : 1))
  return ranked.slice(0, FILE_RULE_LIMIT).map((row) => ({
    id: row.id,
    statement: row.statement,
    status: row.status,
    prs: row.prs,
    last: row.last,
  }))
}

/**
 * One rule row, or nothing when it does not overlap or would be deleted.
 */
function ruleRow(
  rule: Rule,
  files: ReadonlyMap<number, readonly string[]>,
  currentFiles: readonly string[],
  today: string,
): readonly (FileRule & { readonly score: number })[] {
  const status = ruleStatus(rule, today)
  if (status === "delete") return []
  const overlap = ruleOverlap(rule, currentFiles, files)
  if (overlap.score <= 0) return []
  return [{ id: rule.id, statement: rule.statement, status, prs: overlap.prs, last: overlap.last, score: overlap.score }]
}

/**
 * Sum of the related-note score over each distinct evidence pull request that overlaps.
 */
function ruleOverlap(rule: Rule, currentFiles: readonly string[], files: ReadonlyMap<number, readonly string[]>): Overlap {
  const dates = newestEvidence(rule)
  let score = 0
  let prs = 0
  let last = ""
  for (const [pr, date] of dates) {
    const overlap = relatedScore(currentFiles, files.get(pr) ?? [])
    if (overlap <= 0) continue
    score += overlap
    prs += 1
    if (date > last) last = date
  }
  return { score, prs, last }
}

/**
 * The newest evidence date for each pull request.
 */
function newestEvidence(rule: Rule): ReadonlyMap<number, string> {
  const dates = new Map<number, string>()
  for (const entry of rule.evidence) {
    const prev = dates.get(entry.pr)
    if (prev === undefined || entry.date > prev) dates.set(entry.pr, entry.date)
  }
  return dates
}

/**
 * Decisions that overlap files or share a scope, newest first.
 * A scope mismatch applies only when this pull request has scopes, and an exact
 * shared file still keeps the decision.
 */
function matchingDecisions(
  document: LensDocument,
  files: ReadonlyMap<number, readonly string[]>,
  currentFiles: readonly string[],
  prScopes: readonly string[],
): readonly FileDecision[] {
  const matched = document.decisions.filter((decision) => decisionKept(decision, files, currentFiles, prScopes))
  const sorted = [...matched].sort((left, right) => right.date.localeCompare(left.date) || right.pr - left.pr)
  return sorted.slice(0, FILE_DECISION_LIMIT).map((decision) => ({
    id: decision.id,
    statement: decision.statement,
    date: decision.date,
    pr: decision.pr,
  }))
}

/**
 * File overlap, or a shared scope. When this pull request has scopes, a decision
 * whose own scopes share none of them is left out unless the source pull request
 * changed one of the exact files this one changes.
 */
function decisionKept(
  decision: LensDocument["decisions"][number],
  files: ReadonlyMap<number, readonly string[]>,
  currentFiles: readonly string[],
  prScopes: readonly string[],
): boolean {
  const decisionScopes = nonEmpty(decision.scopes ?? [])
  const wanted = nonEmpty(prScopes)
  const source = files.get(decision.pr) ?? []
  const shared = decisionScopes.some((scope) => wanted.includes(scope))
  const exact = sharesFile(currentFiles, source)
  if (wanted.length > 0 && decisionScopes.length > 0 && !shared && !exact) return false
  return relatedScore(currentFiles, source) > 0 || shared
}

/** Scopes other than repo level. */
function nonEmpty(scopes: readonly string[]): readonly string[] {
  return scopes.filter((scope) => scope !== "")
}

/** True when the two pull requests changed the same path. */
function sharesFile(current: readonly string[], source: readonly string[]): boolean {
  const wanted = new Set(current)
  return source.some((file) => wanted.has(file))
}
