import { parentDir } from "../path/parent-dir.ts"

/**
 * Scores one harvested pull request against the files of the pull request being briefed.
 * Each shared path is 1. Each shared parent directory is 0.5, counted once.
 */
export function relatedScore(current: readonly string[], other: readonly string[]): number {
  const paths = new Set(current)
  const dirs = new Set(current.map(parentDir))
  let score = 0
  const seenDirs = new Set<string>()
  for (const file of other) {
    if (paths.has(file)) score += 1
    const dir = parentDir(file)
    if (dirs.has(dir) && !seenDirs.has(dir)) {
      seenDirs.add(dir)
      score += 0.5
    }
  }
  return score
}
