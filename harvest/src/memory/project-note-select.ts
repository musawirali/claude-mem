import { SESSION_FALLBACK_LIMIT, SESSION_SCOPED_LIMIT } from "../constants.ts"
import type { ProjectNote } from "./context-fields.ts"
import { hasWholeWord } from "./whole-word.ts"

/** A vault note reduced to the fields project-note selection needs. */
export interface DatedNote {
  readonly path: string
  readonly text: string
  readonly date: string
  readonly scopes: readonly string[]
}

/** Non-empty scope paths, in order, without duplicates. */
export function scopePaths(scopes: readonly string[]): readonly string[] {
  const seen = new Set<string>()
  const paths: string[] = []
  for (const scope of scopes) {
    if (scope === "" || seen.has(scope)) continue
    seen.add(scope)
    paths.push(scope)
  }
  return paths
}

/**
 * Strings a vault decision or atom must contain as a whole word: the repo key
 * and each full scope path. A scope folder's basename is not a term.
 */
export function mentionTerms(key: string, scopes: readonly string[]): readonly string[] {
  const terms: string[] = []
  if (key.length > 0) terms.push(key)
  for (const scope of scopePaths(scopes)) terms.push(scope)
  return terms
}

/**
 * Session logs for this pull request. A scope match keeps the five newest.
 * Repo level, or no match, keeps the three newest of every log.
 */
export function chooseSessions(logs: readonly DatedNote[], prScopes: readonly string[]): readonly DatedNote[] {
  const ordered = [...logs].sort(byNewest)
  const apps = scopePaths(prScopes)
  if (apps.length === 0) return ordered.slice(0, SESSION_FALLBACK_LIMIT)
  const matched = ordered.filter((log) => log.scopes.some((scope) => apps.includes(scope)))
  if (matched.length === 0) return ordered.slice(0, SESSION_FALLBACK_LIMIT)
  return matched.slice(0, SESSION_SCOPED_LIMIT)
}

/** The pull-request scope a log matched, or the log's own scope when it is a fallback. */
export function sessionScope(log: DatedNote, prScopes: readonly string[]): string {
  for (const scope of scopePaths(prScopes)) {
    if (log.scopes.includes(scope)) return scope
  }
  return log.scopes.find((scope) => scope !== "") ?? ""
}

/**
 * Project decisions, unfiltered, then vault decisions that mention a term.
 * Newest first, capped.
 */
export function chooseDecisions(
  local: readonly DatedNote[],
  vault: readonly DatedNote[],
  terms: readonly string[],
  scopes: readonly string[],
  limit: number,
): readonly ProjectNote[] {
  const matched = vault.filter((note) => mentions(note.text, terms))
  return ranked([...local, ...matched], scopes, "decision", limit)
}

/** Newest notes that mention a term as a whole word, capped. */
export function selectMentions(
  notes: readonly DatedNote[],
  terms: readonly string[],
  scopes: readonly string[],
  kind: ProjectNote["kind"],
  limit: number,
): readonly ProjectNote[] {
  return ranked(notes.filter((note) => mentions(note.text, terms)), scopes, kind, limit)
}

/** Newest notes first, each carrying the scope path it names. */
function ranked(
  notes: readonly DatedNote[],
  scopes: readonly string[],
  kind: ProjectNote["kind"],
  limit: number,
): readonly ProjectNote[] {
  return [...notes].sort(byNewest).slice(0, limit).map((note) => ({
    path: note.path,
    kind,
    scope: matchedScope(note.text, scopes),
    date: note.date,
  }))
}

/** True when the text contains any term as a whole word. */
function mentions(text: string, terms: readonly string[]): boolean {
  return terms.some((term) => hasWholeWord(text, term))
}

/** The first pull-request scope whose full path appears as a whole word. */
function matchedScope(text: string, scopes: readonly string[]): string {
  for (const scope of scopePaths(scopes)) {
    if (hasWholeWord(text, scope)) return scope
  }
  return ""
}

/** Newest date first, then path, so equal dates stay stable. */
function byNewest(left: DatedNote, right: DatedNote): number {
  return right.date.localeCompare(left.date) || left.path.localeCompare(right.path)
}
