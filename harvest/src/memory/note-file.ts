import { Effect, FileSystem, Option, Path } from "effect"
import { NOTE_SCAN_LIMIT } from "../constants.ts"
import { namesOrNone } from "../fs/names-or-none.ts"
import { noteMeta } from "./note-meta.ts"
import type { DatedNote } from "./project-note-select.ts"

const MARKDOWN_SUFFIX = ".md"
const INDEX_NAME = "index.md"
const CONFLICT_COPY = / \d\.md$/u
const FALLBACK_DAY = "1970-01-01"
const NO_MTIME = 0

/**
 * One markdown note. A missing or unreadable file is null.
 * `date` is the frontmatter day, otherwise the file's modification day.
 */
export function readVaultNote(
  fs: FileSystem.FileSystem,
  path: Path.Path,
  vaultDir: string,
  relative: string,
): Effect.Effect<DatedNote | null> {
  return Effect.gen(function* () {
    const file = path.join(vaultDir, ...relative.split("/"))
    const text = yield* fs.readFileString(file).pipe(Effect.catch(() => Effect.succeed(null)))
    if (text === null) return null
    const meta = noteMeta(text)
    const date = meta.date ?? (yield* modifiedDay(fs, file))
    return { path: relative, text, date, scopes: meta.scopes ?? [] }
  })
}

/**
 * The newest markdown files directly in a vault-relative directory.
 * `index.md` and `* [0-9].md` are ignored. A missing directory is empty.
 */
export function notesInDir(
  fs: FileSystem.FileSystem,
  path: Path.Path,
  vaultDir: string,
  relativeDir: string,
): Effect.Effect<readonly DatedNote[]> {
  return Effect.gen(function* () {
    const directory = path.join(vaultDir, ...relativeDir.split("/"))
    const names = yield* newestNames(fs, path, directory)
    const notes: DatedNote[] = []
    for (const name of names) {
      const note = yield* readVaultNote(fs, path, vaultDir, `${relativeDir}/${name}`)
      if (note !== null) notes.push(note)
    }
    return notes
  })
}

/** At most {@link NOTE_SCAN_LIMIT} markdown names, newest modification time first. */
function newestNames(
  fs: FileSystem.FileSystem,
  path: Path.Path,
  directory: string,
): Effect.Effect<readonly string[]> {
  return Effect.gen(function* () {
    const names = yield* listed(fs, directory)
    const ranked = yield* Effect.all(names.map((name) => stamped(fs, path.join(directory, name), name)))
    return [...ranked].sort(byNewestStamp).slice(0, NOTE_SCAN_LIMIT).map((entry) => entry.name)
  })
}

/** Markdown names in a directory, or none when it cannot be read. */
function listed(fs: FileSystem.FileSystem, directory: string): Effect.Effect<readonly string[]> {
  return namesOrNone(fs, directory).pipe(Effect.map((names) => names.filter(isNote)))
}

/** True for a note file. Indexes and cloud-sync conflict copies are not notes. */
function isNote(name: string): boolean {
  return name.endsWith(MARKDOWN_SUFFIX) && name !== INDEX_NAME && !CONFLICT_COPY.test(name)
}

/** A file name and its modification time. */
interface Stamped {
  readonly name: string
  readonly mtimeMs: number
}

/** The modification time of one file. A missing stat sorts as oldest. */
function stamped(fs: FileSystem.FileSystem, file: string, name: string): Effect.Effect<Stamped> {
  return fs.stat(file).pipe(
    Effect.map((info) => ({ name, mtimeMs: Option.match(info.mtime, { onNone: () => NO_MTIME, onSome: (date) => date.getTime() }) })),
    Effect.catch(() => Effect.succeed({ name, mtimeMs: NO_MTIME })),
  )
}

/** Newest modification time first, then name, so equal times stay stable. */
function byNewestStamp(left: Stamped, right: Stamped): number {
  return right.mtimeMs - left.mtimeMs || left.name.localeCompare(right.name)
}

/** The file's modification day, or {@link FALLBACK_DAY} when stat fails. */
function modifiedDay(fs: FileSystem.FileSystem, file: string): Effect.Effect<string> {
  return fs.stat(file).pipe(
    Effect.map((info) => Option.match(info.mtime, { onNone: () => FALLBACK_DAY, onSome: dayStamp })),
    Effect.catch(() => Effect.succeed(FALLBACK_DAY)),
  )
}

/** `YYYY-MM-DD` in UTC. */
function dayStamp(date: Date): string {
  return date.toISOString().slice(0, 10)
}
