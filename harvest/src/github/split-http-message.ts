/** Status line, headers, and body from one `gh api --include` payload. */
export interface HttpMessage {
  readonly status: number
  readonly headers: ReadonlyMap<string, string>
  readonly body: string
}

/**
 * Splits the first HTTP message. Header names are lowercased. Returns null when the text is not an HTTP response.
 */
export function splitHttpMessage(raw: string): HttpMessage | null {
  const crlf = raw.indexOf("\r\n\r\n")
  const lf = raw.indexOf("\n\n")
  const useCrlf = crlf >= 0 && (lf < 0 || crlf <= lf)
  if (crlf < 0 && lf < 0) return null
  const headerEnd = useCrlf ? crlf : lf
  const separator = useCrlf ? 4 : 2
  const headerText = raw.slice(0, headerEnd).replaceAll("\r\n", "\n")
  const statusLine = headerText.split("\n")[0]
  if (statusLine === undefined || !statusLine.startsWith("HTTP/")) return null
  const statusMatch = /HTTP\/\d+(?:\.\d+)?\s+(\d{3})/.exec(statusLine)
  const statusText = statusMatch?.[1]
  if (statusText === undefined) return null
  const headers = new Map<string, string>()
  for (const line of headerText.split("\n").slice(1)) {
    const colon = line.indexOf(":")
    if (colon <= 0) continue
    headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim())
  }
  return { status: Number(statusText), headers, body: raw.slice(headerEnd + separator).trim() }
}
