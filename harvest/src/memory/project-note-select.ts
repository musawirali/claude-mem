import { SESSION_FALLBACK_LIMIT, SESSION_SCOPED_LIMIT } from "../constants.ts"
import { repoKey } from "../identity/repo-key.ts"
import { asciiLower } from "../identity/ascii.ts"
import type { ProjectNote } from "./context-fields.ts"
import { hasWholeWord, hasWholeWordFold } from "./whole-word.ts"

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

/** The project a vault note is matched against. */
export interface MentionTarget {
  readonly projectKey: string
  readonly repoName: string
  readonly scopes: readonly string[]
}

/** A note plus whether the match is the project key or only the bare repo name. */
interface RankedNote {
  readonly note: DatedNote
  readonly rank: number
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
 * Local project decisions, then vault decisions that name this project.
 * A project-key or scope match ranks ahead of a bare repo name. Newest, then path.
 */
export function chooseDecisions(
  local: readonly DatedNote[],
  vault: readonly DatedNote[],
  target: MentionTarget,
  limit: number,
): readonly ProjectNote[] {
  const strong = local.map((note) => ({ note, rank: 0 }))
  return ranked([...strong, ...matched(vault, target)], target.scopes, "decision", limit)
}

/** Notes that name this project, strongest match first, then newest, then path. */
export function selectMentions(
  notes: readonly DatedNote[],
  target: MentionTarget,
  kind: ProjectNote["kind"],
  limit: number,
): readonly ProjectNote[] {
  return ranked(matched(notes, target), target.scopes, kind, limit)
}

/** Vault notes that mention the project, with 0 for a strong match and 1 for a bare repo name. */
function matched(notes: readonly DatedNote[], target: MentionTarget): readonly RankedNote[] {
  return notes.flatMap((note) => {
    const rank = mentionRank(note.text, target)
    return rank === null ? [] : [{ note, rank }]
  })
}

/**
 * 0 when the note names the project key or a full scope path.
 * 1 when it names only the bare repo and no other owner's key.
 * Null when it does not name this project.
 */
function mentionRank(text: string, target: MentionTarget): number | null {
  const bare = repoKey(target.repoName)
  if (target.projectKey.length > 0 && hasWholeWordFold(text, target.projectKey)) return 0
  if (scopePaths(target.scopes).some((scope) => hasWholeWordFold(text, scope))) return 0
  if (bare.length === 0 || !hasWholeWordFold(text, bare)) return null
  if (mentionsOtherOwner(asciiLower(text), bare, target.projectKey)) return null
  return 1
}

/**
 * True when `text` (already ASCII-lowercased) names `<other>/<bare>` as a whole word.
 */
function mentionsOtherOwner(text: string, bare: string, project: string): boolean {
  const needle = `/${bare}`
  let from = 0
  while (from <= text.length) {
    const at = text.indexOf(needle, from)
    if (at < 0) return false
    const token = ownerToken(text, at, bare)
    if (token.length > 0 && token !== project && hasWholeWord(text, token)) return true
    from = at + 1
  }
  return false
}

/** `<owner>/<bare>` covering the slash at `at`, or empty when the owner is not a segment. */
function ownerToken(text: string, slash: number, bare: string): string {
  let start = slash
  while (start > 0 && isSegmentChar(text[start - 1])) start -= 1
  const owner = text.slice(start, slash)
  if (repoKey(owner) !== owner) return ""
  return `${owner}/${bare}`
}

/** True when `char` can sit inside one project-key segment. A slash starts the next segment. */
function isSegmentChar(char: string | undefined): boolean {
  return char !== undefined && /[a-z0-9._-]/u.test(char)
}

/** Newest date first, then path, so equal session dates stay stable. */
function byNewest(left: DatedNote, right: DatedNote): number {
  return right.date.localeCompare(left.date) || left.path.localeCompare(right.path)
}

/** Strong matches first, then newest date, then path. */
function ranked(
  notes: readonly RankedNote[],
  scopes: readonly string[],
  kind: ProjectNote["kind"],
  limit: number,
): readonly ProjectNote[] {
  return [...notes].sort(byRank).slice(0, limit).map((item) => ({
    path: item.note.path,
    kind,
    scope: matchedScope(item.note.text, scopes),
    date: item.note.date,
  }))
}

/** The first pull-request scope whose full path appears as a whole word, ignoring ASCII case. */
function matchedScope(text: string, scopes: readonly string[]): string {
  for (const scope of scopePaths(scopes)) {
    if (hasWholeWordFold(text, scope)) return scope
  }
  return ""
}

/** Strong rank first, then newest date, then path. */
function byRank(left: RankedNote, right: RankedNote): number {
  return left.rank - right.rank || right.note.date.localeCompare(left.note.date) || left.note.path.localeCompare(right.note.path)
}
