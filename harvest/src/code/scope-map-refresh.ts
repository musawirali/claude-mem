import path from "node:path"
import { randomUUID } from "node:crypto"
import { Effect, FileSystem } from "effect"
import { isSafePrName } from "../domain/pr-ref.ts"
import type { RepoLayout } from "../identity/layout.ts"
import type { IdentityListsService } from "../identity/lists.ts"
import { VaultLogger } from "../log/vault-logger.ts"
import { codeLayout } from "./code-layout.ts"
import { codeFailure, type CodeError } from "./code-error.ts"
import { isBranch } from "./git-url.ts"
import { LOCK_POLL_MS, SYNC_LOCK_ATTEMPTS } from "./constants.ts"
import { withCodeLock } from "./lock.ts"
import { logScope } from "./scope-log.ts"
import { RepoQuery } from "./repo-query.ts"
import { realGit, type GitRun } from "./spawn-git.ts"
import { fromApi } from "./scope-map-api.ts"
import { fromClone } from "./scope-map-git.ts"
import type { ScopeBuilt } from "./scope-map-layout.ts"
import { readFresh } from "./scope-map-read.ts"

/**
 * Rebuilds the scope map for `context` and `sync`. A failure is logged without ERROR and returns null.
 */
export function refreshScopeMap(
  stateDir: string,
  owner: string,
  repo: string,
  attempts = SYNC_LOCK_ATTEMPTS,
): Effect.Effect<RepoLayout | null, never, FileSystem.FileSystem | RepoQuery | VaultLogger | IdentityListsService> {
  return refreshScopeMapAt(stateDir, owner, repo, realGit, attempts).pipe(
    Effect.catch((error) => logScope(stateDir, `code scope map: ${error.message}`).pipe(Effect.as(null))),
  )
}

/**
 * The same rebuild with the git runner passed in. Tests use this. `RepoQuery` is still required.
 */
export function refreshScopeMapAt(
  stateDir: string,
  owner: string,
  repo: string,
  git: GitRun,
  attempts: number,
): Effect.Effect<RepoLayout | null, CodeError, FileSystem.FileSystem | RepoQuery | VaultLogger | IdentityListsService> {
  return Effect.gen(function* () {
    if (!isSafePrName(owner) || !isSafePrName(repo)) return yield* codeFailure("owner or repo is not a safe path")
    const layout = codeLayout(stateDir, owner, repo)
    if (layout === null) return yield* codeFailure("owner or repo is not a safe path")
    const fresh = yield* readFresh(layout.scopeFile, Date.now())
    if (fresh !== null) return fresh
    const query = yield* RepoQuery
    const branch = yield* query.branch(owner, repo)
    if (!isBranch(branch)) return yield* codeFailure("default branch is not a safe name")
    const built = yield* builtFrom(layout, owner, repo, branch, git, attempts, query)
    yield* writeMap(layout.scopeFile, built.sha, branch, built.layout)
    return built.layout
  })
}

/**
 * The git listing when a bare clone exists, otherwise one trees response.
 */
function builtFrom(
  layout: NonNullable<ReturnType<typeof codeLayout>>,
  owner: string,
  repo: string,
  branch: string,
  git: GitRun,
  attempts: number,
  query: RepoQuery["Service"],
): Effect.Effect<ScopeBuilt, CodeError, FileSystem.FileSystem | VaultLogger | IdentityListsService> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const hasBare = yield* fs.exists(layout.bare).pipe(Effect.mapError((error) => codeFailure(error.message)))
    if (!hasBare) return yield* fromApi(owner, repo, branch, query)
    return yield* withCodeLock(layout.lockDir, fromClone(layout, branch, git), attempts, LOCK_POLL_MS)
  })
}

/**
 * Writes the scope file by renaming a temp file in the same directory.
 */
function writeMap(
  file: string,
  sha: string,
  branch: string,
  layout: RepoLayout,
): Effect.Effect<void, CodeError, FileSystem.FileSystem> {
  const body = mapBody(sha, branch, layout)
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const dir = path.dirname(file)
    yield* fs.makeDirectory(dir, { recursive: true }).pipe(Effect.mapError((error) => codeFailure(error.message)))
    const temp = path.join(dir, `.${path.basename(file)}.${process.pid}.${randomUUID()}.tmp`)
    yield* fs.writeFileString(temp, body).pipe(Effect.mapError((error) => codeFailure(error.message)))
    yield* fs.rename(temp, file).pipe(Effect.mapError((error) => codeFailure(error.message)))
  })
}

/**
 * The scope-map JSON, with manifest directories sorted.
 */
function mapBody(sha: string, branch: string, layout: RepoLayout): string {
  return `${JSON.stringify({
    sha,
    branch,
    builtAt: new Date().toISOString(),
    monorepo: layout.monorepo,
    manifestDirs: [...layout.manifestDirs].sort(),
  })}\n`
}
