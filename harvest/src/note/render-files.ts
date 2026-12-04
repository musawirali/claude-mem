import { ELLIPSIS, FILE_LIST_CAP, MINUS } from "../constants.ts"
import type { FileRecord } from "../domain/pull-request-record.ts"

/**
 * Sorts files by path so two fetches of the same PR render the same list.
 */
function byPath(files: readonly FileRecord[]): readonly FileRecord[] {
  return [...files].sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
}

/**
 * The file list, capped, with an overflow line. Empty when the PR has no files.
 */
export function renderFiles(files: readonly FileRecord[]): string {
  if (files.length === 0) return ""
  const sorted = byPath(files)
  const shown = sorted.slice(0, FILE_LIST_CAP)
  const lines = shown.map((file) => `- \`${file.path}\` +${file.additions} ${MINUS}${file.deletions}`)
  const extra = sorted.length - shown.length
  if (extra > 0) lines.push(`- ${ELLIPSIS}and ${extra} more`)
  return `## Files\n${lines.join("\n")}`
}
