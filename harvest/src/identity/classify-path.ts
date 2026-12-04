import { pathIgnored } from "./ignored.ts"
import type { IdentityLists } from "./lists.ts"
import { normalizeRepoPath } from "./repo-path.ts"

/** What one repo-relative file contributes to a layout. */
export interface ClassifiedPath {
  readonly marker: boolean
  readonly manifestDir: string | null
}

const NONE: ClassifiedPath = { marker: false, manifestDir: null }

/**
 * A root marker file, and the directory that directly holds a manifest.
 * Files under an ignored folder contribute neither.
 */
export function classifyPath(raw: string, lists: IdentityLists): ClassifiedPath {
  const rel = normalizeRepoPath(raw)
  if (rel === null || rel === "" || pathIgnored(rel)) return NONE
  const slash = rel.lastIndexOf("/")
  const dir = slash < 0 ? "" : rel.slice(0, slash)
  const base = slash < 0 ? rel : rel.slice(slash + 1)
  return {
    marker: dir === "" && lists.markers.has(base),
    manifestDir: lists.manifests.has(base) ? dir : null,
  }
}
