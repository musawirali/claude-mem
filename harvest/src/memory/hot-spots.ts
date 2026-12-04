import { HOT_SPOT_PRS, HOT_SPOT_THREADS } from "../constants.ts"
import { parentDir } from "../path/parent-dir.ts"

/** One directory where my threads cluster. */
export interface HotSpot {
  readonly dir: string
  readonly myThreads: number
  readonly prs: number
}

/** A thread counted toward a directory. */
export interface HotThread {
  readonly pr: number
  readonly path: string
}

/**
 * Directories with at least 3 of my threads across at least 2 pull requests.
 * The list is sorted by directory name.
 */
export function hotSpots(threads: readonly HotThread[]): readonly HotSpot[] {
  const dirs = new Map<string, { threads: number; prs: Set<number> }>()
  for (const thread of threads) {
    const dir = parentDir(thread.path)
    const current = dirs.get(dir) ?? { threads: 0, prs: new Set<number>() }
    current.threads += 1
    current.prs.add(thread.pr)
    dirs.set(dir, current)
  }
  const spots: HotSpot[] = []
  for (const [dir, stats] of dirs) {
    if (stats.threads >= HOT_SPOT_THREADS && stats.prs.size >= HOT_SPOT_PRS) {
      spots.push({ dir, myThreads: stats.threads, prs: stats.prs.size })
    }
  }
  return spots.sort((left, right) => (left.dir < right.dir ? -1 : left.dir > right.dir ? 1 : 0))
}

/**
 * Hot spots a queued pull request's files sit in. A file falls under a directory when it is inside it.
 */
export function spotsForFiles(spots: readonly HotSpot[], files: readonly string[]): readonly HotSpot[] {
  return spots.filter((spot) => files.some((file) => file === spot.dir || file.startsWith(`${spot.dir}/`)))
}
