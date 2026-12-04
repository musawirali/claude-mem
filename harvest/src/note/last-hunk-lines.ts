import { DIFF_HUNK_LINES } from "../constants.ts"

/**
 * Keeps the last lines of a diff hunk. A trailing newline does not count as a line.
 */
export function lastHunkLines(hunk: string): string {
  const normalized = hunk.replaceAll("\r\n", "\n").replaceAll("\r", "\n")
  const ended = normalized.endsWith("\n")
  const lines = normalized.split("\n")
  const content = ended ? lines.slice(0, -1) : lines
  return content.slice(-DIFF_HUNK_LINES).join("\n")
}
