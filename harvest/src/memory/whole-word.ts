import { asciiLower } from "../identity/ascii.ts"

const WORD_CHAR = /[A-Za-z0-9._/-]/u

/**
 * True when `term` occurs in `text` bounded by the start, the end, or a character
 * outside `[A-Za-z0-9._/-]`. `apps/web` does not match `apps/web-admin`.
 */
export function hasWholeWord(text: string, term: string): boolean {
  if (term.length === 0) return false
  let from = 0
  while (from <= text.length) {
    const at = text.indexOf(term, from)
    if (at < 0) return false
    if (bounded(text, at, at + term.length)) return true
    from = at + 1
  }
  return false
}

/**
 * True when `term` occurs in `text` as a whole word, ignoring ASCII case.
 */
export function hasWholeWordFold(text: string, term: string): boolean {
  return hasWholeWord(asciiLower(text), asciiLower(term))
}

/**
 * True when both edges of `[start, end)` are outside the text or not word characters.
 */
function bounded(text: string, start: number, end: number): boolean {
  return edge(text, start - 1) && edge(text, end)
}

/** True when this index is outside the text or holds a non-word character. */
function edge(text: string, index: number): boolean {
  if (index < 0 || index >= text.length) return true
  const char = text[index]
  return char === undefined || !WORD_CHAR.test(char)
}
