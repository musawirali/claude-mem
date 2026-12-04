import { Effect, FileSystem, Option, Path } from "effect"
import { FEEDBACK_LIMIT, FEEDBACK_LOOKBACK_DAYS } from "../constants.ts"
import { namesOrNone } from "../fs/names-or-none.ts"
import { ageDays, utcMidnight } from "../lens/dates.ts"
import { parseBrief } from "../lens/brief/parse-brief.ts"
import { flatKey } from "../identity/project-key.ts"
import { repoKey } from "../identity/repo-key.ts"
import { PROJECTS_DIR, REVIEWS_DIR } from "../lens/constants.ts"
import type { RecentFeedback } from "./context-fields.ts"

/** The lens facts that decide whether a brief was already absorbed. */
interface BriefLens {
  readonly processed: Readonly<Record<string, string>>
  readonly mtimeMs: number
}

/** One feedback line plus the facts that decide whether it is still unabsorbed. */
export interface FeedbackHit {
  readonly pr: number
  readonly date: string
  readonly text: string
  readonly mtimeMs: number
}

/**
 * Unabsorbed `[feedback]` lines from this repo's briefs. Newest section first, capped.
 */
export function recentFeedback(
  vaultDir: string,
  owner: string,
  repo: string,
  today: string,
  lens: BriefLens | null,
): Effect.Effect<readonly RecentFeedback[], never, FileSystem.FileSystem | Path.Path> {
  return Effect.map(feedbackHits(vaultDir, owner, repo), (hits) => selectFeedback(hits, lens, today))
}

/**
 * Keeps recent unabsorbed lines and drops the rest. Newest date first.
 */
export function selectFeedback(hits: readonly FeedbackHit[], lens: BriefLens | null, today: string): readonly RecentFeedback[] {
  const kept = hits.filter((hit) => recentSection(hit.date, today) && unabsorbed(hit, lens))
  const sorted = [...kept].sort((left, right) => right.date.localeCompare(left.date) || right.pr - left.pr)
  return sorted.slice(0, FEEDBACK_LIMIT).map((hit) => ({ pr: hit.pr, date: hit.date, text: hit.text }))
}

/**
 * True when the section date is a real day and not older than the lookback.
 */
function recentSection(date: string, today: string): boolean {
  if (utcMidnight(date) === undefined) return false
  const age = ageDays(date, today)
  return age >= 0 && age <= FEEDBACK_LOOKBACK_DAYS
}

/**
 * True when the lens has not absorbed this brief yet.
 */
function unabsorbed(hit: FeedbackHit, lens: BriefLens | null): boolean {
  if (lens === null) return true
  if (lens.processed[String(hit.pr)] === undefined) return true
  return hit.mtimeMs > lens.mtimeMs
}

/**
 * Feedback lines from every brief file in this repo.
 */
function feedbackHits(
  vaultDir: string,
  owner: string,
  repo: string,
): Effect.Effect<readonly FeedbackHit[], never, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = path.join(vaultDir, PROJECTS_DIR, repoKey(owner), repoKey(repo), REVIEWS_DIR)
    const names = yield* namesOrNone(fs, directory)
    const hits: FeedbackHit[] = []
    for (const name of names) {
      const pr = briefNumber(owner, repo, name)
      if (pr === null) continue
      const found = yield* hitsInFile(fs, path.join(directory, name), pr)
      for (const hit of found) hits.push(hit)
    }
    return hits
  })
}

/**
 * The pull-request number in `<owner>--<repo>-pr-<n>-brief.md`, or null.
 */
function briefNumber(owner: string, repo: string, name: string): number | null {
  const prefix = `${flatKey(owner, repo)}-pr-`
  const suffix = "-brief.md"
  if (!name.startsWith(prefix) || !name.endsWith(suffix)) return null
  const digits = name.slice(prefix.length, name.length - suffix.length)
  if (!/^[1-9]\d*$/.test(digits)) return null
  const number = Number(digits)
  return Number.isSafeInteger(number) ? number : null
}

/**
 * Feedback points in one brief file. A missing mtime drops the file.
 */
function hitsInFile(fs: FileSystem.FileSystem, file: string, pr: number): Effect.Effect<readonly FeedbackHit[]> {
  return Effect.gen(function* () {
    const text = yield* fs.readFileString(file).pipe(Effect.catch(() => Effect.succeed(null)))
    const info = yield* fs.stat(file).pipe(Effect.catch(() => Effect.succeed(null)))
    if (text === null || info === null) return []
    const mtimeMs = Option.match(info.mtime, { onNone: () => null, onSome: (date) => date.getTime() })
    if (mtimeMs === null) return []
    return pointsOf(text, pr, mtimeMs)
  })
}

/**
 * `[feedback]` points under brief headings.
 */
function pointsOf(text: string, pr: number, mtimeMs: number): readonly FeedbackHit[] {
  const hits: FeedbackHit[] = []
  for (const section of parseBrief(text)) {
    for (const point of section.points) {
      if (point.tag !== "feedback") continue
      const trimmed = point.text.trim()
      if (trimmed.length === 0) continue
      hits.push({ pr, date: section.date, text: trimmed, mtimeMs })
    }
  }
  return hits
}
