import { codeHost } from "../code/git-host.ts"
import { isSafePrName, type PrRef } from "../domain/pr-ref.ts"

const PR_REF = /^([^/\s]+)\/([^#\s]+)#(\d+)$/
const PR_URL = /^https?:\/\/([^/\s]+)\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)(?=$|[/?#])/

/**
 * Parses `owner/repo#n` or a pull request URL.
 * A URL whose host is not `GH_HOST` (else `github.com`) is refused.
 * Returns null when the names are unsafe for a path.
 */
export function parsePrRef(
  value: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): PrRef | null {
  const url = PR_URL.exec(value)
  if (url !== null) return fromUrl(url, env)
  return named(PR_REF.exec(value))
}

/**
 * A URL on the host `gh` uses. Any other host is null.
 */
function fromUrl(
  match: RegExpExecArray,
  env: Readonly<Record<string, string | undefined>>,
): PrRef | null {
  const host = match[1]
  if (host === undefined || !sameHost(host, env)) return null
  return named(match)
}

/**
 * Owner, repo, and number from a match. Group 1 is the host for a URL and the owner for `owner/repo#n`.
 */
function named(match: RegExpExecArray | null): PrRef | null {
  if (match === null) return null
  const offset = match.length === 5 ? 1 : 0
  const owner = match[1 + offset]
  const repo = match[2 + offset]
  const rawNumber = match[3 + offset]
  if (owner === undefined || repo === undefined || rawNumber === undefined) return null
  if (!isSafePrName(owner) || !isSafePrName(repo)) return null
  const number = Number(rawNumber)
  if (!Number.isSafeInteger(number) || number <= 0) return null
  return { owner, repo, number }
}

/**
 * True when `host` is the lowercased `GH_HOST`, or `github.com` when that variable is unset.
 */
function sameHost(host: string, env: Readonly<Record<string, string | undefined>>): boolean {
  const expected = codeHost(env)
  if (expected === null) return false
  return host.toLowerCase() === expected
}
