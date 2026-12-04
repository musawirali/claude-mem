import { lstat, readdir } from "node:fs/promises"
import path from "node:path"
import { Effect, FileSystem } from "effect"
import { DOC_DEPTH, DOC_WALK_CAP, IGNORED_DIRS, REPO_DOC_CAP, SCOPE_DOC_CAP, SKIPPED_DOC } from "./constants.ts"

const ignored = new Set(IGNORED_DIRS)
const ROOT_DOCS = ["README.md", "AGENTS.md", "CLAUDE.md"]

/**
 * A scope's docs: its README, other markdown beside it, then `docs/` and `adr/` shallowest first.
 */
export function scopeDocs(root: string, scope: string): Effect.Effect<readonly string[], never, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const dir = scope.length === 0 ? root : path.join(root, scope)
    const listed = directMarkdown(yield* namesOf(dir)).map((name) => repoJoin(scope, name))
    const nested = yield* nestedDocs(dir, scope)
    return [...listed, ...nested].slice(0, SCOPE_DOC_CAP)
  })
}

/**
 * Root README, AGENTS, and CLAUDE, then `docs/` markdown that names a scope.
 */
export function repoDocList(
  root: string,
  keys: ReadonlySet<string>,
): Effect.Effect<readonly string[], never, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const names = yield* namesOf(root)
    const head = ROOT_DOCS.filter((name) => names.includes(name))
    const nested = (yield* walkMd(path.join(root, "docs"), "docs", { seen: 0 })).filter((file) => mentions(file, keys))
    return [...head, ...nested.sort(byShallow)].slice(0, REPO_DOC_CAP)
  })
}

/**
 * Markdown under `<scope>/docs` and `<scope>/adr`, shallowest first.
 */
function nestedDocs(dir: string, scope: string): Effect.Effect<readonly string[], never, FileSystem.FileSystem> {
  const budget: WalkBudget = { seen: 0 }
  return Effect.gen(function* () {
    const docs = yield* walkMd(path.join(dir, "docs"), repoJoin(scope, "docs"), budget)
    const adr = yield* walkMd(path.join(dir, "adr"), repoJoin(scope, "adr"), budget)
    return [...docs, ...adr].sort(byShallow)
  })
}

/**
 * README first, then the other markdown files in that directory, A to Z.
 */
function directMarkdown(names: readonly string[]): readonly string[] {
  const rest = names.filter((name) => isDoc(name) && name !== "README.md").sort()
  if (names.includes("README.md")) return ["README.md", ...rest]
  return rest
}

/**
 * A markdown file worth reading for context. Changelogs are left out.
 */
function isDoc(name: string): boolean {
  return name.endsWith(".md") && !SKIPPED_DOC.test(name)
}

/** How far a walk has gone, shared so the cap applies across both trees. */
interface WalkBudget {
  seen: number
}

/**
 * Every markdown file under `dir`. A symlinked root is skipped. Ignored directories are not entered.
 */
function walkMd(
  dir: string,
  prefix: string,
  budget: WalkBudget,
): Effect.Effect<readonly string[], never, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    if (budget.seen >= DOC_WALK_CAP || !(yield* realDir(dir))) return []
    return yield* walkLevel(dir, prefix, 0, budget)
  })
}

/**
 * True when `dir` is a real directory. A symlink, including one to a directory, is false.
 */
function realDir(dir: string): Effect.Effect<boolean, never> {
  return Effect.tryPromise({
    try: () => lstat(dir),
    catch: () => new Error("missing"),
  }).pipe(Effect.match({ onFailure: () => false, onSuccess: (info) => info.isDirectory() }))
}

/**
 * File names in a directory. A symlink is not listed. A missing directory is empty.
 */
function namesOf(dir: string): Effect.Effect<readonly string[], never> {
  return entriesOf(dir).pipe(Effect.map((entries) => entries.filter((entry) => entry.kind === "file").map((entry) => entry.name)))
}

/**
 * One directory level. Depth is counted from `docs/` or `adr/` itself.
 */
function walkLevel(
  dir: string,
  prefix: string,
  depth: number,
  budget: WalkBudget,
): Effect.Effect<readonly string[], never, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    if (depth > DOC_DEPTH || budget.seen >= DOC_WALK_CAP) return []
    const found: string[] = []
    for (const entry of yield* entriesOf(dir, budget)) {
      if (ignored.has(entry.name) || entry.kind === "link" || entry.kind === "other") continue
      const rel = repoJoin(prefix, entry.name)
      if (entry.kind === "dir" && depth < DOC_DEPTH) found.push(...yield* walkLevel(path.join(dir, entry.name), rel, depth + 1, budget))
      else if (entry.kind === "file" && isDoc(entry.name)) found.push(rel)
    }
    return found
  })
}

/** A directory entry that was not reached through a symlink. */
interface DiskEntry {
  readonly name: string
  readonly kind: "dir" | "file" | "link" | "other"
}

/**
 * Names in a directory, or none when it is missing. `lstat` so a symlink is not a directory.
 */
function entriesOf(dir: string, budget?: WalkBudget): Effect.Effect<readonly DiskEntry[], never> {
  return Effect.tryPromise({
    try: () => readEntries(dir, budget),
    catch: () => new Error("unreadable"),
  }).pipe(Effect.match({ onFailure: () => [], onSuccess: (entries) => entries }))
}

/**
 * `readdir` plus `lstat` for one directory. Stops once the shared cap is reached.
 */
async function readEntries(dir: string, budget?: WalkBudget): Promise<readonly DiskEntry[]> {
  const names = await readdir(dir)
  const entries: DiskEntry[] = []
  for (const name of names) {
    if (budget !== undefined && budget.seen >= DOC_WALK_CAP) break
    if (budget !== undefined) budget.seen += 1
    entries.push({ name, kind: await kindOf(path.join(dir, name)) })
  }
  return entries
}

/**
 * The kind of one path without following a symlink.
 */
async function kindOf(file: string): Promise<DiskEntry["kind"]> {
  const info = await lstat(file)
  if (info.isSymbolicLink()) return "link"
  if (info.isDirectory()) return "dir"
  if (info.isFile()) return "file"
  return "other"
}

/**
 * Joins repo-relative posix segments. An empty parent yields the child alone.
 */
function repoJoin(parent: string, name: string): string {
  if (parent.length === 0) return name
  return `${parent}/${name}`
}

/**
 * Fewer path segments first, then the path text.
 */
function byShallow(left: string, right: string): number {
  const depth = left.split("/").length - right.split("/").length
  if (depth !== 0) return depth
  return left < right ? -1 : left > right ? 1 : 0
}

/**
 * True when any path segment is one of the scope names or folder names.
 */
function mentions(file: string, keys: ReadonlySet<string>): boolean {
  return file.split("/").some((part) => keys.has(part))
}
