import { REDACTED } from "../constants.ts"

/** Compiled patterns, or the line that failed to compile. */
export type LoadedPatterns =
  | { readonly ok: true; readonly patterns: readonly RegExp[] }
  | { readonly ok: false; readonly line: string }

/**
 * Compiles the shared pattern file. Blank lines and `#` comments are skipped.
 * A line that is not a JavaScript regular expression fails the load.
 */
export function loadPatterns(text: string): LoadedPatterns {
  const patterns: RegExp[] = []
  for (const raw of text.split("\n")) {
    const line = raw.trim()
    if (line.length === 0 || line.startsWith("#")) continue
    try {
      patterns.push(new RegExp(line, "g"))
    } catch {
      return { ok: false, line }
    }
  }
  return { ok: true, patterns }
}

/**
 * Replaces every match with `[REDACTED]`. Each pattern is reset so a previous `g` search cannot skip.
 */
export function scrubText(text: string, patterns: readonly RegExp[]): string {
  let out = text
  for (const pattern of patterns) {
    pattern.lastIndex = 0
    out = out.replace(pattern, REDACTED)
  }
  return out
}
