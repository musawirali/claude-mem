import { repoKey } from "./repo-key.ts"

/** Exactly one slash, two lowercase segments, neither `.` nor `..`. CONTRACTS §9a. */
const PROJECT_KEY = /^(?!\.{1,2}\/)(?!.*\/\.{1,2}$)[a-z0-9._-]+\/[a-z0-9._-]+$/u

/**
 * True when `value` is a canonical `<owner>/<repo>` project key.
 */
export function isProjectKey(value: string): boolean {
  return PROJECT_KEY.test(value)
}

/**
 * Lowercase `<owner>/<repo>`, or `""` when either name is not a segment.
 */
export function projectKey(owner: string, repo: string): string {
  const ownerKey = repoKey(owner)
  const repoSegment = repoKey(repo)
  if (ownerKey.length === 0 || repoSegment.length === 0) return ""
  return `${ownerKey}/${repoSegment}`
}

/**
 * `<owner>--<repo>` for wikilinked file names, or `""` when the project key is not valid.
 */
export function flatKey(owner: string, repo: string): string {
  return flatKeyFromProject(projectKey(owner, repo))
}

/**
 * The flat key of a canonical project key, or `""` when `key` is not one.
 */
export function flatKeyFromProject(key: string): string {
  const parts = parseProjectKey(key)
  if (parts === null) return ""
  return `${parts.owner}--${parts.repo}`
}

/**
 * The two segments of a canonical project key, or null.
 */
export function parseProjectKey(key: string): { readonly owner: string; readonly repo: string } | null {
  if (!isProjectKey(key)) return null
  const slash = key.indexOf("/")
  return { owner: key.slice(0, slash), repo: key.slice(slash + 1) }
}

/**
 * True when both pairs name the same project, ignoring case.
 */
export function sameProject(
  leftOwner: string,
  leftRepo: string,
  rightOwner: string,
  rightRepo: string,
): boolean {
  const left = projectKey(leftOwner, leftRepo)
  const right = projectKey(rightOwner, rightRepo)
  return left.length > 0 && left === right
}
