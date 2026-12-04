import { DEFAULT_GIT_HOST } from "./constants.ts"
import { isSafePrName } from "../domain/pr-ref.ts"

/** `GH_HOST` after lowercasing. A port is optional. The name starts and ends with a letter or digit. */
const CODE_HOST = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::[0-9]+)?$/u

/**
 * True when `host` is a code host: it matches {@link CODE_HOST} and contains no `..`.
 */
function hostOk(host: string): boolean {
  return CODE_HOST.test(host) && !host.includes("..")
}

/**
 * `GH_HOST` lowercased when it matches, `github.com` when it is unset, or null when it is set and does not match.
 */
export function codeHost(env: Readonly<Record<string, string | undefined>>): string | null {
  const raw = env["GH_HOST"]
  if (raw === undefined || raw.trim().length === 0) return DEFAULT_GIT_HOST
  const host = raw.trim().toLowerCase()
  if (!hostOk(host)) return null
  return host
}

/**
 * The canonical clone URL. The owner and repo keep the pull request's spelling.
 */
export function canonicalUrl(owner: string, repo: string, host: string): string {
  return `https://${host}/${owner}/${repo}.git`
}

/**
 * True when `url` is `https://<host>/<owner>/<repo>.git` with a code host and safe names.
 */
export function isHttpsCloneUrl(url: string): boolean {
  const match = /^https:\/\/([^/@\s]+)\/([^/\s]+)\/([^/\s]+)\.git$/u.exec(url)
  if (match === null) return false
  const host = match[1]
  const owner = match[2]
  const repo = match[3]
  if (host === undefined || owner === undefined || repo === undefined) return false
  return hostOk(host.toLowerCase()) && isSafePrName(owner) && isSafePrName(repo)
}

/**
 * True for `file:///<absolute path>` with no `.` or `..` segment.
 * The live layer never accepts this. The allowlist checks the protocol separately.
 */
export function isFileCloneUrl(url: string): boolean {
  if (!url.startsWith("file://") || url.includes("\\") || url.includes("\n") || url.includes("?")) return false
  const rest = url.slice("file://".length)
  if (!rest.startsWith("/")) return false
  return rest.split("/").every((part) => part !== "." && part !== "..")
}
