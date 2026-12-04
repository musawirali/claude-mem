import { GIT_SUFFIX } from "./constants.ts"
import { repoKey } from "./repo-key.ts"

/**
 * Repo key for a git remote URL, or null when the URL does not name a safe repo.
 * Order: trailing slashes, one `.git`, lowercase, then the text after the last `/` or `:`.
 */
export function repoKeyFromUrl(url: string): string | null {
  const key = keyFromUrl(url)
  return key === "" ? null : key
}

/**
 * The same URL key as {@link repoKeyFromUrl}, with `""` instead of null.
 */
function keyFromUrl(url: string): string {
  const lower = stripTrailingSlashes(url.trim()).toLowerCase()
  const bare = lower.endsWith(GIT_SUFFIX) ? lower.slice(0, -GIT_SUFFIX.length) : lower
  return repoKey(segmentAfterSeparator(bare))
}

/**
 * Text after the last `/` or `:`. Those are the two separators a remote uses.
 */
function segmentAfterSeparator(url: string): string {
  const slash = url.lastIndexOf("/")
  const colon = url.lastIndexOf(":")
  const cut = slash > colon ? slash : colon
  return cut < 0 ? url : url.slice(cut + 1)
}

/**
 * Removes every trailing slash after trimming.
 */
function stripTrailingSlashes(url: string): string {
  let rest = url
  while (rest.endsWith("/")) rest = rest.slice(0, -1)
  return rest
}
