import { Effect, FileSystem, Path } from "effect"
import { ATOM_NOTE_LIMIT, DECISION_NOTE_LIMIT, PROJECT_NOTE_LIMIT, SCOPE_NOTE_LIMIT } from "../constants.ts"
import { projectKey, repoKey } from "../identity/index.ts"
import { PROJECTS_DIR } from "../lens/constants.ts"
import type { ProjectNote } from "./context-fields.ts"
import { notesInDir, readVaultNote } from "./note-file.ts"
import {
  chooseDecisions,
  chooseSessions,
  scopePaths,
  selectMentions,
  sessionScope,
  type MentionTarget,
} from "./project-note-select.ts"
import type { DatedNote } from "./project-note-select.ts"

const README_FILE = "README.md"
const SCOPES_DIR = "scopes"
const SESSIONS_DIR = "sessions"
const PROJECT_DECISIONS_DIR = "decisions"
const VAULT_DECISIONS_DIR = "30-Decisions"
const ATOMS_DIR = "40-Atoms"

/**
 * Vault notes about this project, in contract order, capped at {@link PROJECT_NOTE_LIMIT}.
 * `scopes` are the pull request's scopes with `""` already removed, most changed files first.
 * Missing files are left out.
 */
export function projectNotes(
  vaultDir: string,
  owner: string,
  repo: string,
  scopes: readonly string[],
): Effect.Effect<readonly ProjectNote[], never, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const ownerKey = repoKey(owner)
    const repoSegment = repoKey(repo)
    const root = `${PROJECTS_DIR}/${ownerKey}/${repoSegment}`
    const target: MentionTarget = { projectKey: projectKey(owner, repo), repoName: repo, scopes }
    const notes: ProjectNote[] = []
    yield* pushExisting(notes, fs, path, vaultDir, `${root}/${README_FILE}`, "project", "")
    for (const scope of scopePaths(scopes).slice(0, SCOPE_NOTE_LIMIT)) {
      yield* pushExisting(notes, fs, path, vaultDir, scopeReadme(root, scope), "scope", scope)
    }
    const sessions = yield* sessionNotes(fs, path, vaultDir, root, scopes)
    const decisions = yield* decisionNotes(fs, path, vaultDir, root, target)
    const atoms = yield* mentioned(fs, path, vaultDir, [ATOMS_DIR], target, "atom", ATOM_NOTE_LIMIT)
    return [...notes, ...sessions, ...decisions, ...atoms].slice(0, PROJECT_NOTE_LIMIT)
  })
}

/** Appends the note when the file exists. */
function pushExisting(
  notes: ProjectNote[],
  fs: FileSystem.FileSystem,
  path: Path.Path,
  vaultDir: string,
  relative: string,
  kind: ProjectNote["kind"],
  scope: string,
): Effect.Effect<void> {
  return Effect.gen(function* () {
    const note = yield* readVaultNote(fs, path, vaultDir, relative)
    if (note === null) return
    notes.push({ path: relative, kind, scope, date: note.date })
  })
}

/** `20-Projects/<owner>/<repo>/scopes/<scope>/README.md`. */
function scopeReadme(root: string, scope: string): string {
  return `${root}/${SCOPES_DIR}/${scope}/${README_FILE}`
}

/**
 * Every note in the project's decisions folder, then vault decisions that name
 * the repo or a full scope path. Newest first, capped.
 */
function decisionNotes(
  fs: FileSystem.FileSystem,
  path: Path.Path,
  vaultDir: string,
  root: string,
  target: MentionTarget,
): Effect.Effect<readonly ProjectNote[]> {
  return Effect.gen(function* () {
    const local = yield* notesInDir(fs, path, vaultDir, `${root}/${PROJECT_DECISIONS_DIR}`)
    const vault = yield* notesInDir(fs, path, vaultDir, VAULT_DECISIONS_DIR)
    return chooseDecisions(local, vault, target, DECISION_NOTE_LIMIT)
  })
}

/** Session logs under the project, chosen for these pull-request scopes. */
function sessionNotes(
  fs: FileSystem.FileSystem,
  path: Path.Path,
  vaultDir: string,
  root: string,
  scopes: readonly string[],
): Effect.Effect<readonly ProjectNote[]> {
  return Effect.gen(function* () {
    const logs = yield* notesInDir(fs, path, vaultDir, `${root}/${SESSIONS_DIR}`)
    return chooseSessions(logs, scopes).map((log) => sessionNote(log, scopes))
  })
}

/** One chosen session log as a project note. */
function sessionNote(log: DatedNote, scopes: readonly string[]): ProjectNote {
  return { path: log.path, kind: "session", scope: sessionScope(log, scopes), date: log.date }
}

/** Notes from several folders that mention the project, newest first. */
function mentioned(
  fs: FileSystem.FileSystem,
  path: Path.Path,
  vaultDir: string,
  directories: readonly string[],
  target: MentionTarget,
  kind: ProjectNote["kind"],
  limit: number,
): Effect.Effect<readonly ProjectNote[]> {
  return Effect.gen(function* () {
    const collected: DatedNote[] = []
    for (const directory of directories) {
      const found = yield* notesInDir(fs, path, vaultDir, directory)
      for (const note of found) collected.push(note)
    }
    return selectMentions(collected, target, kind, limit)
  })
}
