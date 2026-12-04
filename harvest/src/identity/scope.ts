import { IGNORED_DIRS } from "./ignored.ts"
import type { RepoLayout } from "./layout.ts"
import { normalizeRepoPath } from "./repo-path.ts"

/**
 * Scope of a changed path. A changed path is a file, so this is {@link scopeOfFile}.
 */
export function scopeOf(layout: RepoLayout, path: string): string {
  return scopeOfFile(layout, path)
}

/**
 * Scope of a file: the scope of the folder it is in. The file need not exist.
 */
export function scopeOfFile(layout: RepoLayout, path: string): string {
  const rel = normalizeRepoPath(path)
  if (rel === null || rel === "") return ""
  const slash = rel.lastIndexOf("/")
  if (slash < 0) return ""
  return scopeOfDir(layout, rel.slice(0, slash))
}

/**
 * Scope of a folder. The outermost manifest folder on the walk down from the root.
 * An ignored folder stops the walk; a scope already found above it still counts.
 */
export function scopeOfDir(layout: RepoLayout, path: string): string {
  if (!layout.monorepo) return ""
  const rel = normalizeRepoPath(path)
  if (rel === null || rel === "") return ""
  return walk(layout, rel.split("/"))
}

/**
 * Outermost manifest directory. Stops at an ignored folder without discarding a scope above it.
 */
function walk(layout: RepoLayout, parts: readonly string[]): string {
  let acc = ""
  let found = ""
  for (const part of parts) {
    if (IGNORED_DIRS.has(part)) return found
    acc = acc === "" ? part : `${acc}/${part}`
    if (found === "" && layout.manifestDirs.has(acc)) found = acc
  }
  return found
}
