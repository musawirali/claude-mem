import { Effect } from "effect"
import type { LensPrepareInput } from "../api.ts"
import { attemptKey, readAttempts } from "../attempts.ts"
import { ALONE_AFTER_ATTEMPTS } from "../constants.ts"
import { logError } from "../log.ts"
import type { Attempts } from "../model/attempts.ts"
import type { PreparedPr } from "./prepared-pr.ts"
import { projectOf } from "../pr-ref.ts"

/** PRs still owed, and the ones that must be the only PR in their batch. */
export interface Gated {
  readonly kept: readonly PreparedPr[]
  readonly alone: ReadonlySet<string>
}

/**
 * Drops PRs whose rejection count has reached `dropAfter` at the current hash.
 * A count of {@link ALONE_AFTER_ATTEMPTS} or more marks the PR to be batched alone.
 * A stored hash that differs from the current hash counts as zero.
 */
export const gateAttempts = (input: LensPrepareInput, prepared: readonly PreparedPr[]) =>
  Effect.gen(function* () {
    const attempts = yield* readAttempts(input.stateDir)
    const kept: PreparedPr[] = []
    const alone = new Set<string>()
    for (const item of prepared) {
      const count = attemptCount(attempts, item)
      if (count >= input.dropAfter) {
        yield* logError(`drop ${item.ref.line} after ${count} rejected replies`)
        continue
      }
      if (count >= ALONE_AFTER_ATTEMPTS) {
        alone.add(attemptKey(projectOf(item.ref), item.ref.number))
      }
      kept.push(item)
    }
    return { kept, alone }
  })

/** Rejections at this PR's current hash. A different hash is zero. */
const attemptCount = (attempts: Attempts, item: PreparedPr): number => {
  const entry = attempts[attemptKey(projectOf(item.ref), item.ref.number)]
  if (entry === undefined || entry.hash !== item.hash) {
    return 0
  }
  return entry.count
}
