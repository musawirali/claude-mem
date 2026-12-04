import { keyFromRawPath } from "./url-segments.ts"
import { rawPath } from "./url-authority.ts"
import { prepareRemote } from "./url-text.ts"

/**
 * Project key `<owner>/<repo>` from a git remote URL, or null.
 * The parse is lexical: it never uses `URL` and never resolves `.` or `..`.
 */
export function repoKeyFromUrl(url: string): string | null {
  const prepared = prepareRemote(url)
  if (prepared === null) return null
  const path = rawPath(prepared)
  if (path === null) return null
  return keyFromRawPath(path)
}
