import { Data } from "effect"

/** The pull request author is the logged-in user. Context exits 6. Sync counts a skip instead. */
export class OwnPrError extends Data.TaggedError("OwnPrError")<{
  readonly message: string
}> {}
