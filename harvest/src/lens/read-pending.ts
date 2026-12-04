import { Effect } from "effect"
import type { LensEffect } from "./api.ts"
import { logError } from "./log.ts"
import { readOptional } from "./io/read.ts"
import { pendingPath } from "./paths.ts"
import { splitPrLines, type PrRef } from "./pr-ref.ts"

/**
 * Reads pending.txt. A missing file is an empty list.
 * Each bad line is logged once and dropped. The next write of pending.txt leaves it out.
 */
export const readPending = (stateDir: string): LensEffect<readonly PrRef[]> =>
  Effect.gen(function* () {
    const text = yield* readOptional(pendingPath(stateDir))
    if (text === undefined) {
      return none()
    }
    const split = splitPrLines(text)
    for (const line of split.bad) {
      yield* logError(`bad pending line: ${line}`)
    }
    return split.refs
  })

/** An empty PR list. Named so the empty array keeps its element type. */
const none = (): readonly PrRef[] => []
