import path from "node:path"
import { Effect, FileSystem, Option } from "effect"
import { MS_PER_DAY } from "../constants.ts"
import { VaultLogger } from "../log/vault-logger.ts"
import { RECENT_WORKTREE_MS } from "./constants.ts"
import { codeFailure, type CodeError } from "./code-error.ts"
import { logGit } from "./ensure-clone.ts"
import { updateRefDeleteArgs } from "./git-args.ts"
import type { GitLimits } from "./git-refusal.ts"
import { deleteWorktree } from "./remove-worktree.ts"
import { runGit, type GitRun } from "./spawn-git.ts"

/** A worktree directory and the time it was last used. */
interface Aged {
  readonly dir: string
  readonly mtimeMs: number
  readonly pr: number
}

const PR_DIR = /^pr-([1-9][0-9]*)-[0-9a-f]{7}$/u

/**
 * Removes idle worktrees, then the least recently used past the cap.
 * A worktree used in the last two hours is kept. The bare clone stays.
 * The last worktree of a pull request also deletes `refs/vault/pr/<n>`.
 */
export function pruneWorktrees(
  bare: string,
  repoDir: string,
  limits: GitLimits,
  idleDays: number,
  maxWorktrees: number,
  nowMs: number,
  launch?: GitRun,
): Effect.Effect<void, CodeError, FileSystem.FileSystem | VaultLogger> {
  return Effect.gen(function* () {
    const aged = yield* ages(repoDir, nowMs)
    const gone = victims(aged, idleDays, maxWorktrees, nowMs)
    yield* removeEach(bare, gone, limits, launch)
    yield* dropRefs(bare, repoDir, gone, limits, launch)
  })
}

/**
 * Modification times of `pr-<n>-<sha7>` directories.
 */
function ages(repoDir: string, nowMs: number): Effect.Effect<readonly Aged[], CodeError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const dirs = yield* listWorktrees(repoDir)
    return yield* Effect.all(dirs.map((dir) => ageOf(dir, nowMs)))
  })
}

/**
 * Worktree directories directly inside the repo folder.
 */
export function listWorktrees(repoDir: string): Effect.Effect<readonly string[], CodeError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const exists = yield* fs.exists(repoDir).pipe(Effect.mapError((error) => codeFailure(error.message)))
    if (!exists) return []
    const names = yield* fs.readDirectory(repoDir).pipe(Effect.mapError((error) => codeFailure(error.message)))
    return names.filter((name) => PR_DIR.test(name)).map((name) => path.join(repoDir, name))
  })
}

/**
 * The directory's modification time, or `nowMs` when the filesystem has none.
 */
function ageOf(dir: string, nowMs: number): Effect.Effect<Aged, CodeError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const info = yield* fs.stat(dir).pipe(Effect.mapError((error) => codeFailure(error.message)))
    const mtimeMs = Option.match(info.mtime, { onNone: () => nowMs, onSome: (date) => date.getTime() })
    const pr = prNumber(dir)
    if (pr === null) return yield* codeFailure("worktree name is not pr-<n>-<sha>")
    return { dir, mtimeMs, pr }
  })
}

/**
 * Idle directories, then the oldest past the cap that are also older than two hours.
 */
function victims(aged: readonly Aged[], idleDays: number, maxWorktrees: number, nowMs: number): readonly Aged[] {
  const idleMs = idleDays * MS_PER_DAY
  const stale = aged.filter((item) => nowMs - item.mtimeMs >= idleMs && !recent(item, nowMs))
  const fresh = aged.filter((item) => nowMs - item.mtimeMs < idleMs)
  const ranked = [...fresh].sort((left, right) => left.mtimeMs - right.mtimeMs)
  const removable = ranked.filter((item) => !recent(item, nowMs))
  const need = Math.max(0, fresh.length - maxWorktrees)
  return [...stale, ...removable.slice(0, need)]
}

/**
 * True when the worktree was used in the last two hours.
 */
function recent(item: Aged, nowMs: number): boolean {
  return nowMs - item.mtimeMs < RECENT_WORKTREE_MS
}

/**
 * `git worktree remove --force` for each directory.
 */
function removeEach(
  bare: string,
  gone: readonly Aged[],
  limits: GitLimits,
  launch?: GitRun,
): Effect.Effect<void, CodeError, FileSystem.FileSystem | VaultLogger> {
  return Effect.gen(function* () {
    for (const item of gone) yield* deleteWorktree(bare, item.dir, limits, launch)
  })
}

/**
 * Deletes the pull-request ref when none of its worktrees remain.
 */
function dropRefs(
  bare: string,
  repoDir: string,
  gone: readonly Aged[],
  limits: GitLimits,
  launch?: GitRun,
): Effect.Effect<void, CodeError, FileSystem.FileSystem | VaultLogger> {
  return Effect.gen(function* () {
    const left = yield* listWorktrees(repoDir)
    const still = new Set(left.map((dir) => prNumber(dir)).filter((pr): pr is number => pr !== null))
    const dropped = new Set(gone.map((item) => item.pr).filter((pr) => !still.has(pr)))
    for (const pr of dropped) yield* deleteRef(bare, pr, limits, launch)
  })
}

/**
 * `update-ref -d refs/vault/pr/<n>`.
 */
function deleteRef(
  bare: string,
  pr: number,
  limits: GitLimits,
  launch?: GitRun,
): Effect.Effect<void, CodeError, FileSystem.FileSystem | VaultLogger> {
  return Effect.gen(function* () {
    yield* logGit("update-ref")
    yield* runGit(updateRefDeleteArgs(bare, pr, limits.fileProtocol), limits, launch)
  })
}

/**
 * The pull-request number in a worktree directory name.
 */
function prNumber(dir: string): number | null {
  const match = PR_DIR.exec(path.basename(dir))
  const digits = match?.[1]
  if (digits === undefined) return null
  return Number(digits)
}
