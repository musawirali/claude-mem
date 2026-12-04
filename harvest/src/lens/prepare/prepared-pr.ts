import type { BatchPr } from "../model/batch-input.ts"
import type { PrRef } from "../pr-ref.ts"

/** A PR that survived the hash check and is ready to be batched. */
export interface PreparedPr {
  readonly ref: PrRef
  readonly entry: BatchPr
  readonly hash: string
}
