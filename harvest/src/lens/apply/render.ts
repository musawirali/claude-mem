import {
  CAP_ACTIVE,
  CAP_CANDIDATES,
  CAP_DECISIONS,
  CAP_TUNING,
  FEEDBACK_MIN,
  LOOK_FOR_INFERRED_MIN,
  WIKILINKS_PER_LINE,
} from "../constants.ts"
import { byScore } from "./score.ts"
import { emptyMyRules, extractMyRules, joinMyRules } from "./my-rules.ts"
import { yamlPlain } from "./yaml-plain.ts"
import { newestDate, newestPrs } from "../model/evidence-stats.ts"
import type { Decision, LensDocument, Rule, Tuning, TuningEvidence } from "../model/lens-document.ts"
import { flatKeyFromProject } from "../../identity/project-key.ts"
import { compareIds } from "../model/ids.ts"
import { ruleStatus } from "./status.ts"

/** The introduction sentence, up to the repo name. */
const INTRO_BEFORE = "What I look for when I review "

/** The introduction sentence, after the repo name. */
const INTRO_AFTER = ", learned from the reviews I post. Everything below \"My rules\" is rebuilt after each sync; write your own rules under \"My rules\"."

/**
 * Renders `review-lens.md`. The My rules section is copied byte for byte from `previous`
 * when that heading exists, and created empty otherwise.
 */
export const renderLens = (
  document: LensDocument,
  previous: string | undefined,
  today: string,
): string => {
  const preserved = previous === undefined ? undefined : extractMyRules(previous)
  const mine = joinMyRules(preserved ?? emptyMyRules())
  const head = renderHead(document, today)
  const body = [
    renderActive(document, today),
    renderCandidates(document, today),
    renderDecisions(document),
    renderTuning(document),
    renderWeakened(document, today),
  ].join("\n\n")
  return `${head}${mine}${body}\n`
}

/** Frontmatter, title, and the fixed introduction. */
const renderHead = (document: LensDocument, today: string): string => {
  const front = [
    "---",
    `title: ${yamlPlain(`Review lens — ${document.repo}`)}`,
    "type: review-lens",
    `project: ${yamlPlain(document.repo)}`,
    `updated: ${today}`,
    `prs_reviewed: ${reviewedCount(document)}`,
    "---",
  ].join("\n")
  return `${front}\n\n# Review lens — ${document.repo}\n\n${INTRO_BEFORE}${document.repo}${INTRO_AFTER}\n\n`
}

/** PRs whose prepared input is recorded in `processed`, including approve-only PRs. */
const reviewedCount = (document: LensDocument): number => Object.keys(document.processed).length

/** A section heading, with its lines under it. An empty section is just the heading. */
const section = (heading: string, lines: readonly string[]): string =>
  lines.length === 0 ? heading : `${heading}\n${lines.join("\n")}`

/** The capped, ranked active rules. */
const renderActive = (document: LensDocument, today: string): string => {
  const rules = document.rules.filter((rule) => ruleStatus(rule, today) === "active").sort(byScore(today))
  const lines = rules.slice(0, CAP_ACTIVE).map((rule, index) => activeLine(document.repo, rule, index + 1))
  return section("## What I check", lines)
}

/** One numbered active rule. */
const activeLine = (repo: string, rule: Rule, index: number): string => {
  const count = new Set(rule.evidence.map((entry) => entry.pr)).size
  const links = wikilinks(repo, newestPrs(rule.evidence, WIKILINKS_PER_LINE))
  return `${index}. ${rule.statement} Seen ${count}, last ${newestDate(rule.evidence)}. ${links}`
}

/** The capped, ranked candidates. */
const renderCandidates = (document: LensDocument, today: string): string => {
  const rules = document.rules.filter((rule) => ruleStatus(rule, today) === "candidate").sort(byScore(today))
  const lines = rules.slice(0, CAP_CANDIDATES).map((rule) => candidateLine(document.repo, rule))
  return section("## Candidates", lines)
}

/** One candidate bullet. */
const candidateLine = (repo: string, rule: Rule): string => {
  const links = wikilinks(repo, newestPrs(rule.evidence, WIKILINKS_PER_LINE))
  return `- ${rule.statement} Last ${newestDate(rule.evidence)}. ${links}`
}

/** Decisions, newest first, capped. */
const renderDecisions = (document: LensDocument): string => {
  const decisions = [...document.decisions].sort(byDecision).slice(0, CAP_DECISIONS)
  return section("## Standing decisions", decisions.map((decision) => decisionLine(document.repo, decision)))
}

/** Newest date first, then higher id. */
const byDecision = (left: Decision, right: Decision): number =>
  right.date.localeCompare(left.date) || compareIds(right.id, left.id)

/** Opens the scope list that follows a scoped decision. */
const SCOPE_OPEN = " ("

/** Closes that list. */
const SCOPE_CLOSE = ")"

/** Separator between two scope paths. */
const SCOPE_JOIN = ", "

/** One decision bullet. A non-empty scope list follows the statement. */
const decisionLine = (repo: string, decision: Decision): string =>
  `- ${decision.date}: ${decision.statement}${scopeSuffix(decision.scopes ?? [])} ${noteLink(repo, decision.pr)}`

/** ` (apps/web)` or nothing when the decision is repo-wide. */
const scopeSuffix = (scopes: readonly string[]): string =>
  scopes.length === 0 ? "" : `${SCOPE_OPEN}${scopes.join(SCOPE_JOIN)}${SCOPE_CLOSE}`

/**
 * Tuning lines that clear their threshold. The cap drops the lowest evidence rank.
 * The page then lists look-for, then skip, then style.
 */
const renderTuning = (document: LensDocument): string => {
  const ranked = document.tuning.filter(tuningShows).sort(byTuning).slice(0, CAP_TUNING)
  return section("## Brief tuning", [...ranked].sort(byKind).map(tuningLine))
}

/** A look-for shows with one feedback or two inferred PRs. Skip and style show only with feedback. */
export const tuningShows = (tuning: Tuning): boolean => {
  const feedback = countSource(tuning.evidence, "feedback")
  if (feedback >= FEEDBACK_MIN) {
    return true
  }
  const inferred = countSource(tuning.evidence, "inferred")
  return tuning.kind === "look-for" && inferred >= LOOK_FOR_INFERRED_MIN
}

/** Distinct PRs with this tuning source. */
const countSource = (evidence: readonly TuningEvidence[], source: TuningEvidence["source"]): number => {
  const prs = new Set<number>()
  for (const entry of evidence) {
    if (entry.source === source) {
      prs.add(entry.pr)
    }
  }
  return prs.size
}

/** More evidence first, then newer, then lower id. */
const byTuning = (left: Tuning, right: Tuning): number => {
  const countDelta = right.evidence.length - left.evidence.length
  if (countDelta !== 0) {
    return countDelta
  }
  const dateDelta = newestDate(right.evidence).localeCompare(newestDate(left.evidence))
  return dateDelta !== 0 ? dateDelta : compareIds(left.id, right.id)
}

/** Look for, then skip, then style. Within a kind, the evidence rank still applies. */
const byKind = (left: Tuning, right: Tuning): number => {
  const kindDelta = kindRank(left.kind) - kindRank(right.kind)
  return kindDelta !== 0 ? kindDelta : byTuning(left, right)
}

/** Display order of a tuning kind. */
const kindRank = (kind: Tuning["kind"]): number => {
  if (kind === "look-for") {
    return 0
  }
  if (kind === "skip") {
    return 1
  }
  return 2
}

/** One tuning bullet. The count is every evidence entry, not only the qualifying ones. */
const tuningLine = (tuning: Tuning): string =>
  `- ${tuningLabel(tuning.kind)}: ${tuning.statement} (${tuning.evidence.length}\u00d7)`

/** The label in front of a tuning statement. */
const tuningLabel = (kind: Tuning["kind"]): string => {
  if (kind === "look-for") {
    return "Look for"
  }
  if (kind === "style") {
    return "Style"
  }
  return "Skip"
}

/** Every weakened rule. Weakening is concession, so the line names the conceded PRs. */
const renderWeakened = (document: LensDocument, today: string): string => {
  const rules = document.rules.filter((rule) => ruleStatus(rule, today) === "weakened")
  const sorted = [...rules].sort(byWeakened)
  return section("## Weakened", sorted.map((rule) => weakenedLine(document.repo, rule)))
}

/** Newest evidence first, then the lower id. The id comparison is numeric, not lexicographic. */
const byWeakened = (left: Rule, right: Rule): number =>
  newestDate(right.evidence).localeCompare(newestDate(left.evidence)) || compareIds(left.id, right.id)

/** One weakened bullet. The links are the newest conceded PRs. */
const weakenedLine = (repo: string, rule: Rule): string => {
  const conceded = rule.evidence.filter((entry) => entry.outcome === "conceded")
  const links = wikilinks(repo, newestPrs(conceded, WIKILINKS_PER_LINE))
  return `- ${rule.statement} conceded in ${links}`
}

/** Space-separated wikilinks. The target is the note file, so the repo is the key. */
const wikilinks = (repo: string, prs: readonly number[]): string =>
  prs.map((pr) => noteLink(repo, pr)).join(" ")

/** A wikilink to the PR note. The title may keep GitHub's spelling; the link uses the key. */
const noteLink = (project: string, pr: number): string => `[[${flatKeyFromProject(project)}-pr-${pr}]]`
