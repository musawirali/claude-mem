import { Context, type Effect } from "effect"
import type { PrRef } from "../domain/pr-ref.ts"
import type { FileRecord, PullRequestRecord } from "../domain/pull-request-record.ts"
import type { GhUnavailableError } from "../errors/gh-unavailable-error.ts"
import type { GithubApiError } from "../errors/github-api-error.ts"
import type { PullRequestNotFound } from "../errors/pull-request-not-found.ts"

/** Files that changed between two commits, plus the diff text. */
export interface CompareResult {
  readonly files: readonly FileRecord[]
  readonly diff: string
}

/** GitHub reads. Tests replace the whole service. */
export class GithubClient extends Context.Service<
  GithubClient,
  {
    readonly viewerLogin: () => Effect.Effect<string, GhUnavailableError | GithubApiError>
    readonly searchPullRequests: (
      base: string,
      startMs: number,
      endMs: number,
    ) => Effect.Effect<readonly PrRef[], GhUnavailableError | GithubApiError>
    readonly searchIssues: (
      query: string,
      cap: number,
    ) => Effect.Effect<readonly PrRef[], GhUnavailableError | GithubApiError>
    readonly fetchPullRequest: (
      ref: PrRef,
    ) => Effect.Effect<PullRequestRecord, GhUnavailableError | GithubApiError | PullRequestNotFound>
    readonly fetchDiff: (ref: PrRef) => Effect.Effect<string, GhUnavailableError | GithubApiError>
    readonly fetchCompare: (
      ref: PrRef,
      base: string,
      head: string,
    ) => Effect.Effect<CompareResult, GhUnavailableError | GithubApiError>
    readonly callCount: () => Effect.Effect<number>
  }
>()("harvest/GithubClient") {}
