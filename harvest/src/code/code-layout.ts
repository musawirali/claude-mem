import path from "node:path"
import { repoKey } from "../identity/repo-key.ts"
import { sha7 } from "./git-url.ts"

/** Absolute paths for one repository's code cache. Owner and repo are lowercased. */
export interface CodeLayout {
  readonly cacheRoot: string
  readonly ownerDir: string
  readonly bare: string
  readonly repoDir: string
  readonly scopeFile: string
  readonly lockDir: string
  readonly lastFetch: string
  readonly ownerKey: string
  readonly repoDirName: string
}

/**
 * Paths under `<state>/code/<owner>/<repo>`. Null when either name is not a single path segment.
 */
export function codeLayout(stateDir: string, owner: string, repo: string): CodeLayout | null {
  const ownerKey = repoKey(owner)
  const repoDirName = repoKey(repo)
  if (ownerKey.length === 0 || repoDirName.length === 0) return null
  const cacheRoot = path.join(stateDir, "code")
  const ownerDir = path.join(cacheRoot, ownerKey)
  const repoDir = path.join(ownerDir, repoDirName)
  return {
    cacheRoot,
    ownerDir,
    bare: path.join(ownerDir, `${repoDirName}.git`),
    repoDir,
    scopeFile: path.join(ownerDir, `${repoDirName}.scopes.json`),
    lockDir: path.join(ownerDir, `${repoDirName}.lock`),
    lastFetch: path.join(ownerDir, `${repoDirName}.last-fetch`),
    ownerKey,
    repoDirName,
  }
}

/**
 * `<repo>/pr-<n>-<sha7>`. A new head is a new directory.
 */
export function worktreePath(repoDir: string, number: number, sha: string): string {
  return path.join(repoDir, `pr-${number}-${sha7(sha)}`)
}

/**
 * The sibling file written after `worktree add` exits 0.
 */
export function readyPath(worktree: string): string {
  return `${worktree}.ready`
}
