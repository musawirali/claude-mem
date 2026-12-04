import { RETRY_AFTER_CAP_MS } from "../constants.ts"
import { retryAfterMs } from "./retry-after-ms.ts"

/** What the client should do with one `gh` response. */
export type ClassifiedResponse =
  | { readonly _tag: "Ok"; readonly body: string }
  | { readonly _tag: "Auth"; readonly message: string }
  | { readonly _tag: "Retry"; readonly status: number; readonly retryAfterMs: number; readonly message: string }
  | { readonly _tag: "Fail"; readonly status: number; readonly message: string }

/**
 * True when `gh` is present but the user is not logged in.
 * A 403 is not enough: secondary rate limits use 403 too.
 */
function looksLikeAuth(status: number, stderr: string, body: string): boolean {
  if (status === 401) return true
  const text = `${stderr}\n${body}`.toLowerCase()
  return text.includes("gh auth login") || text.includes("authentication required") || text.includes("not logged in")
}

/**
 * 5xx, or a 403/429 that GitHub marks as a secondary rate limit.
 */
function isRetryable(status: number, headers: ReadonlyMap<string, string>, body: string): boolean {
  if (status >= 500 && status <= 599) return true
  if (status !== 403 && status !== 429) return false
  if (headers.has("retry-after")) return true
  const lower = body.toLowerCase()
  return lower.includes("secondary rate limit") || lower.includes("abuse detection")
}

/**
 * One-line excerpt for the log. Bodies can be large JSON.
 */
function snippet(body: string, stderr: string): string {
  const text = (body.length > 0 ? body : stderr).replaceAll("\n", " ").slice(0, 300)
  return text.length === 0 ? "GitHub request failed" : text
}

/**
 * Classifies a parsed HTTP response. A `Retry-After` above the cap fails instead of sleeping.
 */
export function classifyResponse(message: HttpFields, stderr: string, nowMs: number): ClassifiedResponse {
  if (message.status >= 200 && message.status < 300) return { _tag: "Ok", body: message.body }
  const text = snippet(message.body, stderr)
  if (looksLikeAuth(message.status, stderr, message.body)) return { _tag: "Auth", message: text }
  if (isRetryable(message.status, message.headers, message.body)) {
    const wait = retryAfterMs(message.headers, nowMs)
    if (wait > RETRY_AFTER_CAP_MS) return { _tag: "Fail", status: message.status, message: text }
    return { _tag: "Retry", status: message.status, retryAfterMs: wait, message: text }
  }
  return { _tag: "Fail", status: message.status, message: text }
}

/** The fields classifyResponse reads. */
interface HttpFields {
  readonly status: number
  readonly headers: ReadonlyMap<string, string>
  readonly body: string
}
