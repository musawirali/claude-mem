import { Data } from "effect"

/** Stderr when the review POST was sent and the outcome is not known. */
export const POST_UNKNOWN_MESSAGE = "the review may have been posted; check the PR before trying again"

/** The review POST was sent. Exit code 7. The caller must not try again. */
export class PostUnknownError extends Data.TaggedError("PostUnknownError")<{
  readonly message: string
}> {}
