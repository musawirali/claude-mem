import { BRIEF_DIFF_MS } from "../constants.ts"

/** A file the cleanup pass can see. */
export interface DiffFile {
  readonly name: string
  readonly mtimeMs: number
}

/**
 * Diff files whose mtime is more than 14 days before `nowMs`.
 */
export function staleDiffNames(files: readonly DiffFile[], nowMs: number): readonly string[] {
  return files.filter((file) => file.name.endsWith(".diff") && nowMs - file.mtimeMs > BRIEF_DIFF_MS).map((file) => file.name)
}
