import { Effect, FileSystem, Result } from "effect"
import { scopeOf, type RepoLayout } from "../identity/layout.ts"
import type { IdentityListsService } from "../identity/lists.ts"
import { VaultLogger } from "../log/vault-logger.ts"
import { buildCodeBlock, type CodeOutcome } from "./code-block.ts"
import { codeLayout, worktreePath } from "./code-layout.ts"
import { CodeError, codeFailure } from "./code-error.ts"
import { CodeRemote } from "./code-remote.ts"
import { CONTEXT_LOCK_ATTEMPTS, LOCK_POLL_MS } from "./constants.ts"
import { RepoQuery } from "./repo-query.ts"
import { refreshScopeMap } from "./scope-map.ts"
import { syncWorktree, type SyncRequest, type SyncedTree } from "./sync-worktree.ts"

/** The pull request whose worktree `context` needs. */
export interface CodeRequest {
  readonly stateDir: string
  readonly owner: string
  readonly repo: string
  readonly number: number
  readonly headSha: string
  readonly files: readonly string[]
  readonly idleDays: number
  readonly maxWorktrees: number
}

/** `code` plus the scope paths memory should see. `""` means repo level. */
export interface CodeResult extends CodeOutcome {
  readonly memoryScopes: readonly string[]
}

/**
 * The code block, or null plus one line. A cache failure is logged and is not fatal.
 * The scope map is refreshed either way.
 */
export function syncCode(
  request: CodeRequest,
): Effect.Effect<CodeResult, never, FileSystem.FileSystem | VaultLogger | CodeRemote | RepoQuery | IdentityListsService> {
  return Effect.gen(function* () {
    const prepared = yield* Effect.result(prepare(request))
    if (Result.isFailure(prepared)) return yield* finish(request, prepared.failure)
    const synced = yield* Effect.result(syncWorktree(prepared.success))
    if (Result.isFailure(synced)) return yield* finish(request, synced.failure)
    return yield* finish(request, synced.success)
  })
}

/**
 * Scope map, then either the code block or the logged failure.
 */
function finish(
  request: CodeRequest,
  synced: SyncedTree | CodeError,
): Effect.Effect<CodeResult, never, FileSystem.FileSystem | VaultLogger | RepoQuery | IdentityListsService> {
  return Effect.gen(function* () {
    const map = yield* refreshScopeMap(request.stateDir, request.owner, request.repo)
    if (synced instanceof CodeError) return yield* report(synced, request.files, map)
    const block = yield* Effect.result(buildCodeBlock(synced.worktree, synced.headSha, request.repo, request.files, map))
    if (Result.isFailure(block)) return yield* report(block.failure, request.files, map)
    const built = block.success
    return { code: built, codeError: null, memoryScopes: memoryScopePaths(built.scopes.map((scope) => scope.path)) }
  })
}

/**
 * The lock and the paths for this repository.
 */
function prepare(request: CodeRequest): Effect.Effect<SyncRequest, CodeError, CodeRemote> {
  return Effect.gen(function* () {
    const remote = yield* CodeRemote
    const layout = codeLayout(request.stateDir, request.owner, request.repo)
    if (layout === null) return yield* codeFailure("owner or repo is not a safe path")
    return requestOf(request, layout, remote)
  })
}

/**
 * Paths and the live remote for one repository.
 */
function requestOf(
  request: CodeRequest,
  layout: NonNullable<ReturnType<typeof codeLayout>>,
  remote: CodeRemote["Service"],
): SyncRequest {
  return {
    cacheRoot: layout.cacheRoot,
    bare: layout.bare,
    repoDir: layout.repoDir,
    worktree: worktreePath(layout.repoDir, request.number, request.headSha),
    lockDir: layout.lockDir,
    lastFetch: layout.lastFetch,
    number: request.number,
    headSha: request.headSha,
    remoteUrl: remote.urlFor(request.owner, request.repo),
    fileProtocol: remote.fileProtocol,
    idleDays: request.idleDays,
    maxWorktrees: request.maxWorktrees,
    attempts: CONTEXT_LOCK_ATTEMPTS,
    waitMs: LOCK_POLL_MS,
  }
}

/**
 * One ERROR line in the vault log, and scope paths from the map when the worktree is missing.
 */
function report(
  error: CodeError,
  files: readonly string[],
  map: RepoLayout | null,
): Effect.Effect<CodeResult, never, VaultLogger> {
  return Effect.gen(function* () {
    const logger = yield* VaultLogger
    yield* logger.log(`ERROR code cache: ${error.message}`)
    return { code: null, codeError: error.message, memoryScopes: mapScopes(files, map) }
  })
}

/**
 * Scopes of the changed files from the scope map. Empty when there is no map.
 */
function mapScopes(files: readonly string[], map: RepoLayout | null): readonly string[] {
  if (map === null) return []
  return memoryScopePaths(files.map((file) => scopeOf(map, file)))
}

/**
 * Scope paths for memory. Repo level (`""`) is dropped. The first occurrence of each path stays.
 */
function memoryScopePaths(paths: readonly string[]): readonly string[] {
  const kept: string[] = []
  for (const scope of paths) {
    if (scope.length > 0 && !kept.includes(scope)) kept.push(scope)
  }
  return kept
}
