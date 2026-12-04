/** Marker GitHub appends. It is not a diff line and does not advance the new-side cursor. */
const NO_NEWLINE = "\\ No newline at end of file"

/** `@@ -oldStart[,oldCount] +newStart[,newCount] @@`. A missing count means 1. */
const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/

/** One changed file from `GET pulls/<n>/files`. A rename is keyed by `filename`. */
export interface DiffFile {
  readonly filename: string
  readonly patch: string | null
}

/**
 * New-side line numbers that appear in a file patch.
 * A missing patch (binary or too large) has no valid lines, so every comment goes in the body.
 * Context and `+` lines count. `-` lines and the no-newline marker do not.
 */
export function validNewLines(patch: string | null): ReadonlySet<number> {
  const lines = new Set<number>()
  if (patch === null || patch.length === 0) return lines
  let cursor: number | null = null
  for (const raw of patch.split("\n")) cursor = consumePatchLine(stripCr(raw), cursor, lines)
  return lines
}

/**
 * Valid new-side lines keyed by the file's current path. A rename is keyed by `filename`, not the old path.
 */
export function linesByPath(files: readonly DiffFile[]): ReadonlyMap<string, ReadonlySet<number>> {
  const map = new Map<string, ReadonlySet<number>>()
  for (const file of files) map.set(file.filename, validNewLines(file.patch))
  return map
}

/**
 * Advances the new-side cursor. Returns the cursor to use on the next line.
 */
function consumePatchLine(line: string, cursor: number | null, lines: Set<number>): number | null {
  const start = HUNK_HEADER.exec(line)?.[1]
  if (start !== undefined) return Number(start)
  if (cursor === null || line === NO_NEWLINE || line.startsWith("-")) return cursor
  if (line.startsWith("+") || line.startsWith(" ")) {
    lines.add(cursor)
    return cursor + 1
  }
  return cursor
}

/**
 * Removes one trailing CR so a CRLF patch matches the same markers.
 */
function stripCr(line: string): string {
  return line.endsWith("\r") ? line.slice(0, -1) : line
}
