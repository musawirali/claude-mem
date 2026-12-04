import { asciiLower, trimAscii } from "./ascii.ts"

/** A repo key is this, and it is not `.` or `..`. CONTRACTS §9a. */
const KEY_PATTERN = /^[a-z0-9._-]+$/u

/**
 * Lowercase key for one owner or repo segment, or `""` when it cannot be a folder.
 * Accepts only `a-z`, digits, `.`, `_`, and `-`, and rejects `.` and `..`.
 * Case folding is ASCII (`A–Z` only), matching `LC_ALL=C`.
 */
export function repoKey(name: string): string {
  const key = asciiLower(trimAscii(name))
  if (key === "." || key === ".." || !KEY_PATTERN.test(key)) return ""
  return key
}
