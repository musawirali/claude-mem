import { repoKey } from "./repo-key.ts"

const AZURE_GIT = "_git"

/**
 * Project key from a raw path, or null. Dot segments are not resolved.
 */
export function keyFromRawPath(raw: string): string | null {
  const parts = dropAzureGit(raw.split("/").filter((part) => part.length > 0))
  if (parts.length < 2) return null
  const repo = parts[parts.length - 1]
  const owner = parts[parts.length - 2]
  if (owner === undefined || repo === undefined) return null
  if (owner.startsWith("_")) return null
  if (repoKey(owner) !== owner || repoKey(repo) !== repo) return null
  return `${owner}/${repo}`
}

/**
 * Drops a second-to-last `_git` segment so Azure HTTPS matches Azure SSH.
 */
function dropAzureGit(parts: readonly string[]): readonly string[] {
  if (parts.length < 3) return parts
  if (parts[parts.length - 2] !== AZURE_GIT) return parts
  const repo = parts[parts.length - 1]
  if (repo === undefined) return parts
  return [...parts.slice(0, -2), repo]
}
