import { hasWhitespace } from "./url-text.ts"

const SCHEMES = new Set(["https", "http", "ssh", "git"])
const DIGITS = /^[0-9]+$/u
const LETTER = /^[a-z]$/u

/**
 * The raw path of a prepared remote, or null when the URL names no path.
 * A scheme URL never falls through to the scp-like branch.
 */
export function rawPath(url: string): string | null {
  const marker = url.indexOf("://")
  if (marker >= 0) return schemePath(url, marker)
  return scpPath(url)
}

/**
 * The path after a `https`, `http`, `ssh`, or `git` authority. Null for any other scheme.
 */
function schemePath(url: string, marker: number): string | null {
  const scheme = url.slice(0, marker)
  if (!SCHEMES.has(scheme)) return null
  const rest = url.slice(marker + 3)
  const slash = rest.indexOf("/")
  if (slash < 0) return null
  const authority = rest.slice(0, slash)
  if (!authorityOk(authority)) return null
  return rest.slice(slash + 1)
}

/**
 * True when the authority has a host and, if it has a port, that port is digits.
 */
function authorityOk(authority: string): boolean {
  if (authority.length === 0 || hasWhitespace(authority)) return false
  const at = authority.lastIndexOf("@")
  const hostPort = at >= 0 ? authority.slice(at + 1) : authority
  return hostPortOk(hostPort)
}

/**
 * True when `host[:port]` is non-empty. A port outside an IPv6 `[...]` must be digits.
 */
function hostPortOk(hostPort: string): boolean {
  if (hostPort.length === 0 || hasWhitespace(hostPort)) return false
  if (hostPort.startsWith("[")) return ipv6Ok(hostPort)
  const colon = hostPort.indexOf(":")
  if (colon < 0) return true
  if (hostPort.indexOf(":", colon + 1) >= 0) return false
  const host = hostPort.slice(0, colon)
  const port = hostPort.slice(colon + 1)
  return host.length > 0 && DIGITS.test(port)
}

/**
 * True for `[addr]` or `[addr]:port` with a numeric port.
 */
function ipv6Ok(hostPort: string): boolean {
  const end = hostPort.indexOf("]")
  if (end <= 1) return false
  const host = hostPort.slice(1, end)
  if (host.includes("[")) return false
  const after = hostPort.slice(end + 1)
  if (after.length === 0) return true
  if (!after.startsWith(":")) return false
  return DIGITS.test(after.slice(1))
}

/**
 * The path after the first `:` of an scp-like URL. A single letter host is a drive path.
 */
function scpPath(url: string): string | null {
  const colon = url.indexOf(":")
  if (colon <= 0) return null
  const host = url.slice(0, colon)
  if (host.includes("/") || hasWhitespace(host) || LETTER.test(host)) return null
  return url.slice(colon + 1)
}
