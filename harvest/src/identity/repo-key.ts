/** A repo key is this, and it is not `.` or `..`. CONTRACTS §9a. */
const KEY_PATTERN = /^[a-z0-9._-]+$/u

/**
 * Lowercase GitHub repo name used as `20-Projects/<key>/`.
 * Empty when the name is not a single safe path segment.
 */
export function repoKey(name: string): string {
  const key = name.trim().toLowerCase()
  if (key === "." || key === ".." || !KEY_PATTERN.test(key)) return ""
  return key
}
