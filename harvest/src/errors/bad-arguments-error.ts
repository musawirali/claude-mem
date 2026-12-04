import { Data } from "effect"

/** The command line broke the harvester contract. Exit code 2. */
export class BadArgumentsError extends Data.TaggedError("BadArgumentsError")<{
  readonly message: string
}> {}
