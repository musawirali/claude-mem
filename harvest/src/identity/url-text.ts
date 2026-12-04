import { asciiLower, trimAscii } from "./ascii.ts"
import { GIT_SUFFIX } from "./constants.ts"

/**
 * True when `value` contains ASCII or Unicode whitespace.
 */
export function hasWhitespace(value: string): boolean {
  return /\s/u.test(value)
}

/**
 * Removes every trailing `/`.
 */
function stripTrailingSlashes(value: string): string {
  let rest = value
  while (rest.endsWith("/")) rest = rest.slice(0, -1)
  return rest
}

/**
 * Trim, drop trailing slashes, ASCII-lowercase, and strip one trailing `.git`.
 * Null when nothing remains. CONTRACTS §9a steps 1–4.
 */
export function prepareRemote(url: string): string | null {
  const trimmed = trimAscii(url)
  if (trimmed.length === 0 || trimmed.includes("\n") || trimmed.includes("\r")) return null
  const stripped = stripTrailingSlashes(trimmed)
  if (stripped.length === 0) return null
  const lower = asciiLower(stripped)
  if (!lower.endsWith(GIT_SUFFIX)) return lower
  const bare = lower.slice(0, -GIT_SUFFIX.length)
  return bare.length === 0 ? null : bare
}
