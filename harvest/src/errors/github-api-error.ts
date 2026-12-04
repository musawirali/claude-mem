import { Data } from "effect"

/** GitHub failed in a way the harvester will not retry, or retries are exhausted. Exit code 4. */
export class GithubApiError extends Data.TaggedError("GithubApiError")<{
  readonly message: string
  readonly status: number
}> {}
