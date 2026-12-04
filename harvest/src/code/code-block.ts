import path from "node:path"
import { Effect, FileSystem } from "effect"
import { layer as nodePath } from "@effect/platform-node/NodePath"
import { layoutForFiles } from "../identity/disk.ts"
import { scopeOf, type RepoLayout } from "../identity/layout.ts"
import { IdentityListsService } from "../identity/lists.ts"
import type { CodeError } from "./code-error.ts"
import { repoDocList, scopeDocs } from "./scope-docs.ts"
import { scopeName } from "./scope-name.ts"

/** One scope the pull request touches. Paths are repo-relative. */
export interface ScopeEntry {
  readonly path: string
  readonly name: string
  readonly files: number
  readonly docs: readonly string[]
}

/** The `code` object `context` prints. */
export interface CodeBlock {
  readonly worktree: string
  readonly headSha: string
  readonly monorepo: boolean
  readonly scopes: readonly ScopeEntry[]
  readonly repoDocs: readonly string[]
}

/** `code` when the cache worked, otherwise one line in `codeError`. */
export interface CodeOutcome {
  readonly code: CodeBlock | null
  readonly codeError: string | null
}

/**
 * Scopes and docs for the worktree at the pull request's head.
 */
export function buildCodeBlock(
  worktree: string,
  headSha: string,
  repo: string,
  files: readonly string[],
  map: RepoLayout | null,
): Effect.Effect<CodeBlock, CodeError, FileSystem.FileSystem | IdentityListsService> {
  return Effect.gen(function* () {
    const lists = yield* IdentityListsService
    const layout = yield* layoutForFiles(worktree, files, lists).pipe(Effect.provide(nodePath))
    const scopes = yield* scopeEntries(worktree, layout, map, repo, files)
    const repoDocs = yield* repoDocList(worktree, scopeKeys(scopes, repo))
    return { worktree, headSha, monorepo: layout.monorepo, scopes, repoDocs }
  })
}

/**
 * One entry per scope, the scope with the most changed files first.
 */
function scopeEntries(
  root: string,
  layout: RepoLayout,
  map: RepoLayout | null,
  repo: string,
  files: readonly string[],
): Effect.Effect<readonly ScopeEntry[], never, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const counts = yield* fileCounts(root, layout, map, files)
    const built: ScopeEntry[] = []
    for (const scope of ordered(counts)) built.push(yield* oneScope(root, scope, counts.get(scope) ?? 0, repo))
    return built
  })
}

/**
 * Name and docs for one scope.
 */
function oneScope(
  root: string,
  scope: string,
  files: number,
  repo: string,
): Effect.Effect<ScopeEntry, never, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    if (yield* scopeMissing(root, scope)) return missingScope(scope, files)
    const name = yield* scopeName(root, scope, repo)
    const docs = yield* scopeDocs(root, scope)
    return { path: scope, name, files, docs }
  })
}

/**
 * A scope folder the pull request removed. The name is the folder basename and there are no docs.
 */
function missingScope(scope: string, files: number): ScopeEntry {
  const parts = scope.split("/")
  return { path: scope, name: parts[parts.length - 1] ?? scope, files, docs: [] }
}

/**
 * True when `scope` is a folder that is not in the worktree. The repo root is the worktree itself.
 */
function scopeMissing(root: string, scope: string): Effect.Effect<boolean, never, FileSystem.FileSystem> {
  if (scope.length === 0) return Effect.succeed(false)
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const exists = yield* fs.exists(path.join(root, scope)).pipe(
      Effect.match({ onFailure: () => false, onSuccess: (value) => value }),
    )
    return !exists
  })
}

/**
 * Changed files per scope. A repo that is not a monorepo has one empty-path entry.
 */
function fileCounts(
  root: string,
  layout: RepoLayout,
  map: RepoLayout | null,
  files: readonly string[],
): Effect.Effect<Map<string, number>, never, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const counts = new Map<string, number>()
    if (!layout.monorepo) {
      counts.set("", files.length)
      return counts
    }
    for (const file of files) {
      const scope = yield* scopeFor(root, layout, map, file)
      counts.set(scope, (counts.get(scope) ?? 0) + 1)
    }
    return counts
  })
}

/**
 * The scope at the pull-request head. A deleted file whose head scope is repo level uses the scope map.
 */
function scopeFor(
  root: string,
  layout: RepoLayout,
  map: RepoLayout | null,
  file: string,
): Effect.Effect<string, never, FileSystem.FileSystem> {
  const atHead = scopeOf(layout, file)
  if (atHead !== "" || map === null) return Effect.succeed(atHead)
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const exists = yield* fs.exists(path.join(root, file)).pipe(Effect.match({ onFailure: () => true, onSuccess: (value) => value }))
    if (exists) return ""
    return scopeOf(map, file)
  })
}

/**
 * Most changed files first. Equal counts use the path, with `""` first.
 */
function ordered(counts: Map<string, number>): readonly string[] {
  return [...counts.keys()].sort((left, right) => compareScopes(counts, left, right))
}

/**
 * Descending file count, then ascending path.
 */
function compareScopes(counts: Map<string, number>, left: string, right: string): number {
  const byCount = (counts.get(right) ?? 0) - (counts.get(left) ?? 0)
  if (byCount !== 0) return byCount
  return left < right ? -1 : left > right ? 1 : 0
}

/**
 * Names and folder basenames used to pick `docs/<scope>/…`.
 */
function scopeKeys(scopes: readonly ScopeEntry[], repo: string): ReadonlySet<string> {
  const keys = new Set<string>()
  for (const scope of scopes) addKey(keys, scope, repo)
  return keys
}

/**
 * Adds one scope's package name and folder name.
 */
function addKey(keys: Set<string>, scope: ScopeEntry, repo: string): void {
  if (scope.name.length > 0) keys.add(packageBase(scope.name))
  keys.add(scope.path.length === 0 ? repo : baseName(scope.path))
}

/**
 * `name` with a leading `@org/` removed, so `@acme/messaging` matches `docs/messaging/`.
 */
function packageBase(name: string): string {
  const slash = name.lastIndexOf("/")
  const bare = slash >= 0 ? name.slice(slash + 1) : name
  return bare.length > 0 ? bare : name
}

/**
 * The last path segment.
 */
function baseName(scopePath: string): string {
  const parts = scopePath.split("/")
  return parts[parts.length - 1] ?? scopePath
}
