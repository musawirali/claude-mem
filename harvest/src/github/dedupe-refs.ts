import { prRefKey, type PrRef } from "../domain/pr-ref.ts"

/**
 * Keeps the first copy of each pull request. Search is the union of two queries.
 */
export function dedupeRefs(refs: readonly PrRef[]): readonly PrRef[] {
  const seen = new Set<string>()
  const out: PrRef[] = []
  for (const ref of refs) {
    const key = prRefKey(ref)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(ref)
  }
  return out
}
