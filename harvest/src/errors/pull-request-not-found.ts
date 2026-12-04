import { Data } from "effect"

/** The pull request is gone. The run skips it instead of failing the sync. */
export class PullRequestNotFound extends Data.TaggedError("PullRequestNotFound")<{
  readonly ref: string
}> {}
