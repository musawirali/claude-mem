import { Effect, Layer, Ref, Schema } from "effect"
import { ChildProcessSpawner } from "effect/process"
import type { PrRef } from "../domain/pr-ref.ts"
import { prRefKey } from "../domain/pr-ref.ts"
import { GhUnavailableError } from "../errors/gh-unavailable-error.ts"
import { GithubApiError } from "../errors/github-api-error.ts"
import { VaultLogger } from "../log/vault-logger.ts"
import { ghCall, type GhLogger } from "./gh-call.ts"
import type { GhSpawner } from "./run-gh.ts"
import { compareDiffArgs, compareJsonArgs, diffArgs, pullRequestArgs, searchArgs, userArgs } from "./gh-args.ts"
import { GithubClient } from "./github-client.ts"
import { githubRetrySchedule } from "./retry-schedule.ts"
import { loadPullRequest, type GraphqlQuery } from "./load-pull-request.ts"
import { parseUnknownJson } from "./parse-unknown-json.ts"
import { UserSchema } from "./pr-schema.ts"
import { readEnvelope } from "./read-envelope.ts"
import { decodeSearchPage } from "./search-page.ts"
import { searchWindow } from "./search-window.ts"
import { CompareFilesSchema } from "./compare-schema.ts"

/**
 * One `gh` call followed by JSON decoding. GraphQL bodies are reduced to `data`.
 * A secondary rate limit hiding in a 200 response is retried with the same schedule.
 */
function fetchJson(
  spawner: GhSpawner,
  logger: GhLogger,
  calls: Ref.Ref<number>,
  label: string,
  args: readonly string[],
  graphql: boolean,
): Effect.Effect<unknown, GithubApiError | GhUnavailableError> {
  const once = Effect.gen(function* () {
    const body = yield* ghCall(spawner, logger, calls, label, args)
    const parsed = yield* parseUnknownJson(body)
    if (!graphql) return parsed
    return yield* readEnvelope(parsed)
  })
  return once.pipe(
    Effect.retry({ schedule: githubRetrySchedule, while: (error) => error._tag === "RetryableGithubError" }),
    Effect.mapError((error) =>
      error._tag === "RetryableGithubError"
        ? new GithubApiError({ message: `GitHub request failed after retries: ${error.message}`, status: error.status })
        : error,
    ),
  )
}

/**
 * The live client. Every call goes through the user's `gh` binary.
 */
export const GithubClientLive: Layer.Layer<
  GithubClient,
  never,
  ChildProcessSpawner.ChildProcessSpawner | VaultLogger
> = Layer.effect(
  GithubClient,
  Effect.gen(function* () {
    const calls = yield* Ref.make(0)
    const logger = yield* VaultLogger
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const json = (label: string, args: readonly string[], graphql: boolean) => fetchJson(spawner, logger, calls, label, args, graphql)
    const text = (label: string, args: readonly string[]) => ghCall(spawner, logger, calls, label, args)
    return {
      callCount: () => Ref.get(calls),
      viewerLogin: () =>
        Effect.gen(function* () {
          const raw = yield* json("user", userArgs(), false)
          return yield* Schema.decodeUnknownEffect(UserSchema)(raw).pipe(
            Effect.map((user) => user.login),
            Effect.mapError((error) => new GithubApiError({ message: `user: ${error.message}`, status: 0 })),
          )
        }),
      searchPullRequests: (base, startMs, endMs) =>
        searchWindow(base, startMs, endMs, false, (query, page) =>
          Effect.gen(function* () {
            const raw = yield* json(`search p${page}`, searchArgs(query, page), false)
            const decoded = yield* decodeSearchPage(raw)
            if (decoded.incomplete) yield* logger.log(`search page ${page} incomplete`)
            return decoded
          }),
          (message) => logger.log(message),
        ),
      searchIssues: (query, cap) =>
        Effect.gen(function* () {
          const refs: PrRef[] = []
          for (let page = 1; refs.length < cap && page <= 10; page += 1) {
            const raw = yield* json(`search p${page}`, searchArgs(query, page), false)
            const decoded = yield* decodeSearchPage(raw)
            for (const ref of decoded.refs) {
              if (refs.length < cap) refs.push(ref)
            }
            if (decoded.itemCount < 100) return refs
          }
          return refs
        }),
      fetchPullRequest: (ref: PrRef) => {
        const fetch = (query: GraphqlQuery) => json(`graphql ${prRefKey(ref)} ${query.kind}`, pullRequestArgs(ref, query), true)
        return loadPullRequest(ref, fetch)
      },
      fetchDiff: (ref) => text(`diff ${prRefKey(ref)}`, diffArgs(ref.owner, ref.repo, ref.number)),
      fetchCompare: (ref, base, head) =>
        Effect.gen(function* () {
          const raw = yield* json(`compare ${prRefKey(ref)}`, compareJsonArgs(ref.owner, ref.repo, base, head), false)
          const decoded = yield* Schema.decodeUnknownEffect(CompareFilesSchema)(raw).pipe(
            Effect.mapError((error) => new GithubApiError({ message: `compare: ${error.message}`, status: 0 })),
          )
          const diff = yield* text(`compare diff ${prRefKey(ref)}`, compareDiffArgs(ref.owner, ref.repo, base, head))
          const files = (decoded.files ?? []).map((file) => ({
            path: file.filename,
            additions: file.additions ?? 0,
            deletions: file.deletions ?? 0,
          }))
          return { files, diff }
        }),
    }
  }),
)
