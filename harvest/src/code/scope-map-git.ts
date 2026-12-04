import path from "node:path"
import { Effect, FileSystem } from "effect"
import { IdentityListsService } from "../identity/lists.ts"
import type { CodeLayout } from "./code-layout.ts"
import type { CodeError } from "./code-error.ts"
import { FILE_PROTOCOL_NEVER } from "./file-protocol.ts"
import { catFileBlobArgs, fetchDefaultArgs, lsTreeArgs, revParseDefaultArgs } from "./git-args.ts"
import { runGit, runGitPaths, spawnGit, type GitRun } from "./spawn-git.ts"
import { hasRootMarker, layoutOf, ROOT_FILES, unread, type ScopeBuilt } from "./scope-map-layout.ts"
import { touchFile } from "./touch-file.ts"

/**
 * Fetch, rev-parse, ls-tree, and the root manifests when no marker file already decided.
 */
export function fromClone(
  layout: CodeLayout,
  branch: string,
  git: GitRun,
): Effect.Effect<ScopeBuilt, CodeError, FileSystem.FileSystem | IdentityListsService> {
  return Effect.gen(function* () {
    const limits = { cacheRoot: layout.cacheRoot, fileProtocol: FILE_PROTOCOL_NEVER }
    yield* runGit(fetchDefaultArgs(layout.bare, branch, FILE_PROTOCOL_NEVER), limits, git)
    yield* touchFile(layout.lastFetch, Date.now())
    const sha = (yield* runGit(revParseDefaultArgs(layout.bare, FILE_PROTOCOL_NEVER), limits, git)).trim()
    const paths = yield* runGitPaths(lsTreeArgs(layout.bare, FILE_PROTOCOL_NEVER), limits, git)
    const read = yield* rootFromClone(layout.bare, paths, git)
    return { sha, layout: yield* layoutOf(paths, read) }
  })
}

/**
 * `cat-file` of the root manifests. Skipped when a marker file is already at the root.
 */
function rootFromClone(
  bare: string,
  paths: readonly string[],
  git: GitRun,
): Effect.Effect<(name: string) => string | undefined, CodeError, FileSystem.FileSystem | IdentityListsService> {
  return Effect.gen(function* () {
    const lists = yield* IdentityListsService
    if (hasRootMarker(paths, lists)) return unread
    const texts = new Map<string, string>()
    for (const file of ROOT_FILES) {
      const text = yield* catBlob(bare, file, git)
      if (text !== undefined) texts.set(file, text)
    }
    return (name: string) => texts.get(name)
  })
}

/**
 * The text of one root blob, or undefined when git has no such object.
 */
function catBlob(bare: string, file: string, git: GitRun): Effect.Effect<string | undefined, CodeError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const limits = { cacheRoot: path.dirname(path.dirname(bare)), fileProtocol: FILE_PROTOCOL_NEVER }
    const result = yield* spawnGit(catFileBlobArgs(bare, file, FILE_PROTOCOL_NEVER), limits, git)
    if (result.exitCode !== 0) return undefined
    return result.stdout
  })
}
