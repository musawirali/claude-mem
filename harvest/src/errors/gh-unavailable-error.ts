import { Data } from "effect"

/** `gh` is not installed or the user is not logged in. Exit code 3. */
export class GhUnavailableError extends Data.TaggedError("GhUnavailableError")<{
  readonly message: string
}> {}
