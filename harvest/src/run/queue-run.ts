import { Effect, FileSystem, Path } from "effect"
import { FETCH_CONCURRENCY, QUEUE_CAP } from "../constants.ts"
import type { HarvestConfig } from "../config/harvest-config.ts"
import type { PrRef } from "../domain/pr-ref.ts"
import type { PullRequestRecord } from "../domain/pull-request-record.ts"
import { prRefKey } from "../domain/pr-ref.ts"
import type { HarvestError } from "../errors/exit-code-for.ts"
import { dedupeRefs } from "../github/dedupe-refs.ts"
import { GithubClient } from "../github/github-client.ts"
import { directReviewQuery, teamReviewQuery } from "../github/search-queries.ts"
import { sameProject } from "../identity/project-key.ts"
import { hotSpots } from "../memory/hot-spots.ts"
import type { HarvestedPr } from "../model/harvested-pr.ts"
import { readHarvestDocs } from "../state/read-harvest.ts"
import type { ReviewPoint } from "../queue/re-review.ts"
import { queuePull, type QueuePull } from "./queue-document.ts"

/** The JSON object `queue` prints. */
export interface QueueDocument {
  readonly login: string
  readonly prs: readonly QueuePull[]
}

/** Search hits before each pull request is fetched. */
interface Requested {
  readonly login: string
  readonly refs: readonly PrRef[]
  readonly directKeys: ReadonlySet<string>
}

/**
 * Direct requests win when a pull request was found by both searches.
 */
function requested(direct: ReadonlySet<string>, ref: PrRef): "direct" | "team" {
  return direct.has(prRefKey(ref)) ? "direct" : "team"
}

/**
 * Hot spots for one project, from the harvested JSON already on disk.
 */
function spotsFor(docs: readonly HarvestedPr[], owner: string, repo: string) {
  return hotSpots(docs.flatMap((doc) => sameProject(doc.owner, doc.repo, owner, repo)
    ? doc.threads.map((thread) => ({ pr: doc.number, path: thread.path }))
    : []))
}

/**
 * Review points the re-review check reads. A missing time stays empty.
 */
function reviewPoints(record: PullRequestRecord): readonly ReviewPoint[] {
  return record.reviews.map((review) => ({
    state: review.state,
    submittedAt: review.submittedAt ?? "",
    commitOid: review.commitOid,
  }))
}

/**
 * Direct and team review requests, direct first, capped.
 */
function findRequested(config: HarvestConfig): Effect.Effect<Requested, HarvestError, GithubClient> {
  return Effect.gen(function* () {
    const client = yield* GithubClient
    const login = yield* client.viewerLogin()
    const direct = yield* client.searchIssues(directReviewQuery(config.org, login), QUEUE_CAP)
    const team = yield* client.searchIssues(teamReviewQuery(config.org, login), QUEUE_CAP)
    const refs = dedupeRefs([...direct, ...team]).slice(0, QUEUE_CAP)
    return { login, refs, directKeys: new Set(direct.map(prRefKey)) }
  })
}

/**
 * Fetches each requested pull request. A missing one becomes null and is dropped later.
 */
function fetchQueue(refs: readonly PrRef[]): Effect.Effect<readonly (PullRequestRecord | null)[], HarvestError, GithubClient> {
  return Effect.gen(function* () {
    const client = yield* GithubClient
    return yield* Effect.forEach(refs, (ref) => client.fetchPullRequest(ref).pipe(
      Effect.catchTag("PullRequestNotFound", () => Effect.succeed(null)),
    ), { concurrency: FETCH_CONCURRENCY })
  })
}

/**
 * One queue row, or null for a draft or a missing pull request.
 */
function keptRow(
  record: PullRequestRecord | null | undefined,
  ref: PrRef | undefined,
  directKeys: ReadonlySet<string>,
  docs: readonly HarvestedPr[],
): QueuePull | null {
  if (record === null || record === undefined || ref === undefined || record.isDraft) return null
  return queuePull({
    repo: `${record.owner}/${record.repo}`,
    number: record.number,
    title: record.title,
    url: record.url,
    author: record.authorLogin,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    requested: requested(directKeys, ref),
    additions: record.additions,
    deletions: record.deletions,
    changedFiles: record.changedFiles,
    ci: record.ciState,
    files: record.files,
    reviews: reviewPoints(record),
    commits: record.commits,
    spots: spotsFor(docs, record.owner, record.repo),
  })
}

/**
 * Queue rows in search order. Drafts and missing pull requests are left out.
 */
function queueRows(found: Requested, fetched: readonly (PullRequestRecord | null)[], docs: readonly HarvestedPr[]): QueuePull[] {
  const prs: QueuePull[] = []
  for (let index = 0; index < fetched.length; index += 1) {
    const row = keptRow(fetched[index], found.refs[index], found.directKeys, docs)
    if (row !== null) prs.push(row)
  }
  return prs
}

/**
 * Open, non-draft pull requests where a review is requested. Direct requests are listed first.
 */
export function runQueue(config: HarvestConfig): Effect.Effect<QueueDocument, HarvestError, GithubClient | FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* () {
    const found = yield* findRequested(config)
    const docs = yield* readHarvestDocs(config.stateDir)
    const fetched = yield* fetchQueue(found.refs)
    return { login: found.login, prs: queueRows(found, fetched, docs) }
  })
}
