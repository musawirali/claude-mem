import { Effect } from "effect"
import { recordRejection } from "../attempts.ts"
import { invalid } from "../errors.ts"
import { logError } from "../log.ts"
import type { BatchInput } from "../model/batch-input.ts"

/**
 * Records one rejection for every PR in the batch, logs the reason, and fails.
 * The lens, pending list, and batch files are left as they were.
 */
export const rejectClassifier = (stateDir: string, batch: BatchInput, reason: string, file: string) =>
  Effect.gen(function* () {
    yield* logError(reason)
    yield* recordRejection(stateDir, batch)
    return yield* invalid(reason, file)
  })
