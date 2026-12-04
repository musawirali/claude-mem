const FRONT_MARK = "---"
const DATE_LINE = /^date:\s*"?(\d{4}-\d{2}-\d{2})"?\s*$/
const SCOPES_FLOW = /^scopes:\s*\[(.*)\]\s*$/u
const QUOTED_SCOPE = /"([^"]*)"/gu

/** `date` and `scopes` from a note's frontmatter. Either is absent when the key is. */
export interface NoteMeta {
  readonly date: string | undefined
  readonly scopes: readonly string[] | undefined
}

/**
 * Reads `date` and `scopes` from a leading frontmatter block.
 * A file with no block yields neither.
 */
export function noteMeta(text: string): NoteMeta {
  const body = frontmatter(text)
  if (body === undefined) return { date: undefined, scopes: undefined }
  return { date: frontDate(body), scopes: frontScopes(body) }
}

/** The text between the first pair of `---` lines, when the file opens with one. */
function frontmatter(text: string): string | undefined {
  const lines = text.split(/\r?\n/)
  if (lines[0] !== FRONT_MARK) return undefined
  const end = lines.indexOf(FRONT_MARK, 1)
  if (end < 0) return undefined
  return lines.slice(1, end).join("\n")
}

/** The first `date:` value that is a calendar day. */
function frontDate(body: string): string | undefined {
  for (const line of body.split("\n")) {
    const found = DATE_LINE.exec(line)?.[1]
    if (found !== undefined) return found
  }
  return undefined
}

/**
 * The one-line `scopes` flow list, or undefined when that line is absent.
 * Only double-quoted elements count, so `apps/web` does not match `apps/web-admin`.
 */
function frontScopes(body: string): readonly string[] | undefined {
  for (const line of body.split("\n")) {
    const inner = SCOPES_FLOW.exec(line)?.[1]
    if (inner !== undefined) return quotedScopes(inner)
  }
  return undefined
}

/** Double-quoted elements of a flow list, in order. An empty pair is dropped. */
function quotedScopes(inner: string): readonly string[] {
  const pattern = new RegExp(QUOTED_SCOPE.source, "gu")
  return [...inner.matchAll(pattern)].flatMap((found) => {
    const value = found[1]
    return value === undefined || value.length === 0 ? [] : [value]
  })
}
