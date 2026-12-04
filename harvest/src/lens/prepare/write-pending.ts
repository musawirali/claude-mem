import { dedupeRefs, type PrRef } from "../pr-ref.ts"
import { atomicWrite } from "../io/atomic-write.ts"
import { pendingPath } from "../paths.ts"

/**
 * Rewrites pending.txt as every PR that is still owed, including ones waiting for a later round.
 * Hash-skipped PRs and PRs dropped after too many rejections are absent.
 * Lines are sorted so the file is stable.
 */
export const writePending = (stateDir: string, refs: readonly PrRef[]) => {
  const lines = dedupeRefs(refs).map((ref) => ref.line).sort(compareLines)
  const text = lines.length === 0 ? "" : `${lines.join("\n")}\n`
  return atomicWrite(pendingPath(stateDir), text)
}

/** Lexicographic order for stable pending files. */
const compareLines = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0
