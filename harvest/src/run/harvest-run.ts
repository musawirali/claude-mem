import { Clock, Effect, FileSystem, Path } from "effect"
import { FETCH_CONCURRENCY, PR_ATTEMPT_LIMIT } from "../constants.ts"
import type { HarvestConfig } from "../config/harvest-config.ts"
import { resolveSince } from "../cli/resolve-since.ts"
import { parsePrRef } from "../cli/parse-pr-ref.ts"
import type { PrRef } from "../domain/pr-ref.ts"
import { prRefKey } from "../domain/pr-ref.ts"
import type { HarvestError } from "../errors/exit-code-for.ts"
import { dedupeRefs } from "../github/dedupe-refs.ts"
import { GithubClient } from "../github/github-client.ts"
import { commenterQuery, reviewedQuery } from "../github/search-queries.ts"
import { SYNC_LOCK_ATTEMPTS } from "../code/constants.ts"
import { RepoQuery } from "../code/repo-query.ts"
import { refreshScopeMap } from "../code/scope-map.ts"
import type { IdentityListsService } from "../identity/lists.ts"
import { VaultLogger } from "../log/vault-logger.ts"
import { formatHarvestedAt } from "../note/format-harvested-at.ts"
import { loadScrubber } from "../scrub/load-scrubber.ts"
import { readReviewSync, writeReviewSync, type ReviewSync } from "../state/review-sync.ts"
import { clearLensState } from "../state/clear-lens.ts"
import { briefRescans } from "./brief-rescan.ts"
import { processPr, type ProcessedPr } from "./process-pr.ts"
import type { HarvestSummary } from "./harvest-summary.ts"

/** One settled pull request, success or failure, still tied to its ref. */
type SettledPr =
  | { readonly ok: true; readonly value: ProcessedPr; readonly ref: PrRef }
  | { readonly ok: false; readonly error: HarvestError; readonly ref: PrRef }

/** Values gathered before the per-PR fetch starts. */
interface PreparedHarvest {
  readonly logger: VaultLogger["Service"]
  readonly client: GithubClient["Service"]
  readonly scrub: (text: string) => string
  readonly nowMs: number
  readonly stored: ReviewSync
  readonly single: boolean
  readonly since: string
  readonly login: string
  readonly refs: readonly PrRef[]
}

/** Running totals while successes are applied. */
interface FoldCounts {
  unchanged: number
  skipped: number
}

/**
 * True for sync `--pr`. That run does not search or move the cursor.
 */
function isSingle(config: HarvestConfig): boolean {
  return config.command._tag === "sync" && config.command.pr !== undefined
}

/**
 * Retry keys that still parse. A bad key is ignored.
 */
function retryRefs(retry: ReadonlyMap<string, number>): readonly PrRef[] {
  const pending: PrRef[] = []
  for (const key of retry.keys()) {
    const ref = parsePrRef(key)
    if (ref !== null) pending.push(ref)
  }
  return pending
}

/**
 * Pull requests to fetch. Retry entries go first. `--pr` does not search or rescan briefs.
 */
function collectRefs(
  config: HarvestConfig,
  login: string,
  startMs: number,
  endMs: number,
  retry: ReadonlyMap<string, number>,
  lastSyncedAt: string | undefined,
): Effect.Effect<readonly PrRef[], HarvestError, GithubClient | FileSystem.FileSystem | Path.Path | VaultLogger> {
  const single = config.command._tag === "sync" ? config.command.pr : undefined
  if (single !== undefined) return Effect.succeed([single])
  return Effect.gen(function* () {
    const client = yield* GithubClient
    const reviewed = yield* client.searchPullRequests(reviewedQuery(config.org, login), startMs, endMs)
    const commented = yield* client.searchPullRequests(commenterQuery(config.org, login), startMs, endMs)
    const extra = yield* briefRescans(config.vaultDir, config.stateDir, lastSyncedAt)
    return dedupeRefs([...retryRefs(retry), ...reviewed, ...commented, ...extra])
  })
}

/**
 * Records a per-PR failure. The third failure drops the PR and is logged with ERROR.
 */
function noteFailure(sync: ReviewSync, key: string, logger: VaultLogger["Service"]): Effect.Effect<ReviewSync> {
  const attempts = (sync.retry.get(key) ?? 0) + 1
  const retry = new Map(sync.retry)
  if (attempts >= PR_ATTEMPT_LIMIT) {
    retry.delete(key)
    return logger.log(`ERROR giving up ${key} after ${attempts} attempts`).pipe(Effect.as({ ...sync, retry }))
  }
  retry.set(key, attempts)
  return logger.log(`retry ${key} attempt ${attempts}`).pipe(Effect.as({ ...sync, retry }))
}

/**
 * Applies one settled pull request to the cursor and the counters.
 */
function applySuccess(sync: ReviewSync, item: ProcessedPr, changed: string[], counts: FoldCounts): ReviewSync {
  const retry = new Map(sync.retry)
  retry.delete(item.key)
  const hashes = new Map(sync.hashes)
  if (item.hash !== undefined) hashes.set(item.key, item.hash)
  if (item.skipped) counts.skipped += 1
  else if (item.changed) changed.push(item.key)
  else counts.unchanged += 1
  return { ...sync, retry, hashes }
}

/**
 * Loads the cursor, the login, and the refs for this run.
 */
function prepareHarvest(config: HarvestConfig): Effect.Effect<
  PreparedHarvest,
  HarvestError,
  GithubClient | VaultLogger | FileSystem.FileSystem | Path.Path
> {
  return Effect.gen(function* () {
    const logger = yield* VaultLogger
    const client = yield* GithubClient
    const scrub = yield* loadScrubber(config.patternsPath)
    const nowMs = yield* Clock.currentTimeMillis
    const loaded = yield* readReviewSync(config.stateDir)
    if (loaded.resetLens) yield* clearLensState(config.stateDir)
    const stored = loaded.sync
    const single = isSingle(config)
    const since = yield* sinceFor(config, stored, nowMs)
    const login = yield* client.viewerLogin()
    yield* logger.log(`start login=${login} since=${since}${single ? " pr-only" : ""}`)
    const refs = yield* collectRefs(config, login, Date.parse(since), nowMs, single ? new Map() : stored.retry, stored.lastSyncedAt)
    return { logger, client, scrub, nowMs, stored, single, since, login, refs }
  })
}

/**
 * The search window. An explicit flag ignores the stored cursor.
 */
function sinceFor(config: HarvestConfig, stored: ReviewSync, nowMs: number): Effect.Effect<string, HarvestError> {
  const sinceFlag = config.command._tag === "sync" ? config.command.since : undefined
  const daysFlag = config.command._tag === "sync" ? config.command.days : undefined
  return resolveSince({
    sinceFlag,
    daysFlag,
    lastSyncedAt: sinceFlag !== undefined || daysFlag !== undefined ? undefined : stored.lastSyncedAt,
    nowMs,
  })
}

/**
 * Fetches every ref. A failure stays attached to that ref instead of aborting the batch.
 */
function settleRefs(
  config: HarvestConfig,
  run: PreparedHarvest,
): Effect.Effect<readonly SettledPr[], HarvestError, GithubClient | FileSystem.FileSystem | Path.Path | VaultLogger> {
  return Effect.forEach(run.refs, (ref) => processPr({
    ref,
    login: run.login,
    ignore: config.ignoreLogins,
    vaultDir: config.vaultDir,
    stateDir: config.stateDir,
    scrub: run.scrub,
    previousHash: run.stored.hashes.get(prRefKey(ref)),
    previousSyncedAt: run.stored.lastSyncedAt,
  }).pipe(Effect.match({
    onFailure: (error): SettledPr => ({ ok: false, error, ref }),
    onSuccess: (value): SettledPr => ({ ok: true, value, ref }),
  })), { concurrency: FETCH_CONCURRENCY })
}

/**
 * Folds successes into the cursor. One failure on a single-PR run stops the run.
 */
function foldSettled(run: PreparedHarvest, settled: readonly SettledPr[]): Effect.Effect<
  { readonly sync: ReviewSync; readonly changed: string[]; readonly counts: FoldCounts },
  HarvestError
> {
  return Effect.gen(function* () {
    const changed: string[] = []
    const counts: FoldCounts = { unchanged: 0, skipped: 0 }
    let sync: ReviewSync = { ...run.stored, login: run.login }
    for (const item of settled) sync = yield* applySettled(run, sync, item, changed, counts)
    return { sync, changed, counts }
  })
}

/**
 * Applies one settled item. A single-PR failure is returned as the effect error.
 */
function applySettled(
  run: PreparedHarvest,
  sync: ReviewSync,
  item: SettledPr,
  changed: string[],
  counts: FoldCounts,
): Effect.Effect<ReviewSync, HarvestError> {
  if (item.ok) return Effect.succeed(applySuccess(sync, item.value, changed, counts))
  if (!run.single) return noteFailure(sync, prRefKey(item.ref), run.logger)
  return Effect.fail(item.error)
}

/**
 * Writes the cursor. A full search moves `lastSyncedAt`. A single PR writes hashes only.
 */
function persistSync(
  config: HarvestConfig,
  run: PreparedHarvest,
  sync: ReviewSync,
): Effect.Effect<ReviewSync, HarvestError, FileSystem.FileSystem | Path.Path> {
  if (!run.single) return writeAdvanced(config.stateDir, sync, run.nowMs, run.login)
  if (sync.hashes.size === 0) return Effect.succeed(sync)
  const saved = { ...run.stored, hashes: sync.hashes, login: run.stored.login ?? run.login }
  return writeReviewSync(config.stateDir, saved).pipe(Effect.as(sync))
}

/**
 * Stores the advanced cursor and returns it for the summary.
 */
function writeAdvanced(stateDir: string, sync: ReviewSync, nowMs: number, login: string): Effect.Effect<ReviewSync, HarvestError, FileSystem.FileSystem | Path.Path> {
  const next = { ...sync, lastSyncedAt: formatHarvestedAt(nowMs), login }
  return writeReviewSync(stateDir, next).pipe(Effect.as(next))
}

/**
 * The summary line after the cursor has been written.
 */
function summaryOf(run: PreparedHarvest, changed: readonly string[], counts: FoldCounts, sync: ReviewSync): HarvestSummary {
  return {
    login: run.login,
    since: run.since,
    scanned: run.refs.length,
    changed,
    unchanged: counts.unchanged,
    skipped: counts.skipped,
    retrying: sync.retry.size,
  }
}

/**
 * Sorts the changed keys, logs the totals, and builds the summary.
 */
function finishHarvest(
  config: HarvestConfig,
  run: PreparedHarvest,
  settled: readonly SettledPr[],
): Effect.Effect<HarvestSummary, HarvestError, GithubClient | VaultLogger | FileSystem.FileSystem | Path.Path | RepoQuery | IdentityListsService> {
  return Effect.gen(function* () {
    const folded = yield* foldSettled(run, settled)
    const sync = yield* persistSync(config, run, folded.sync)
    const changed = folded.changed.sort()
    const calls = yield* run.client.callCount()
    yield* run.logger.log(`done scanned=${run.refs.length} changed=${changed.length} calls=${calls}`)
    yield* refreshChanged(config.stateDir, changed)
    return summaryOf(run, changed, folded.counts, sync)
  })
}

/**
 * Refreshes the scope map of each changed repo. A busy lock waits ten seconds, then that repo is skipped.
 */
function refreshChanged(
  stateDir: string,
  keys: readonly string[],
): Effect.Effect<void, never, FileSystem.FileSystem | RepoQuery | VaultLogger | IdentityListsService> {
  return Effect.gen(function* () {
    const seen = new Set<string>()
    for (const key of keys) {
      const ref = ownerRepo(key)
      if (ref === null || seen.has(ref.id)) continue
      seen.add(ref.id)
      yield* refreshScopeMap(stateDir, ref.owner, ref.repo, SYNC_LOCK_ATTEMPTS)
    }
  })
}

/**
 * `owner/repo` from `<owner/repo#n>`.
 */
function ownerRepo(key: string): { readonly id: string; readonly owner: string; readonly repo: string } | null {
  const hash = key.lastIndexOf("#")
  if (hash <= 0) return null
  const pair = key.slice(0, hash)
  const slash = pair.indexOf("/")
  if (slash <= 0 || slash === pair.length - 1) return null
  const owner = pair.slice(0, slash)
  const repo = pair.slice(slash + 1)
  return { id: pair, owner, repo }
}

/**
 * Runs sync. A finished search moves `lastSyncedAt` even when some pull requests are still in `retry`.
 * `--pr` and `context` do not change `lastSyncedAt` or `retry`.
 */
export function harvest(config: HarvestConfig): Effect.Effect<
  HarvestSummary,
  HarvestError,
  GithubClient | VaultLogger | FileSystem.FileSystem | Path.Path | RepoQuery | IdentityListsService
> {
  return Effect.gen(function* () {
    const run = yield* prepareHarvest(config)
    const settled = yield* settleRefs(config, run)
    return yield* finishHarvest(config, run, settled)
  })
}
