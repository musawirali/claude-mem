import { Clock, Effect, FileSystem, Path } from "effect"
import { CodeRemote } from "../code/code-remote.ts"
import { RepoQuery } from "../code/repo-query.ts"
import { syncCode, type CodeResult } from "../code/sync-code.ts"
import type { IdentityListsService } from "../identity/lists.ts"
import { VaultLogger } from "../log/vault-logger.ts"
import { cleanupDiffs } from "../brief/cleanup-diffs.ts"
import type { HarvestConfig } from "../config/harvest-config.ts"
import type { PrRef } from "../domain/pr-ref.ts"
import type { PullRequestRecord } from "../domain/pull-request-record.ts"
import { prRefKey } from "../domain/pr-ref.ts"
import { GithubApiError } from "../errors/github-api-error.ts"
import { OwnPrError } from "../errors/own-pr-error.ts"
import { VaultWriteError } from "../errors/vault-write-error.ts"
import type { HarvestError } from "../errors/exit-code-for.ts"
import { GithubClient } from "../github/github-client.ts"
import { isMe } from "../github/is-me.ts"
import { loadContextMemory } from "../memory/load-context-memory.ts"
import { rankRelated } from "../memory/rank-related.ts"
import { loadScrubber } from "../scrub/load-scrubber.ts"
import { readHarvestDocs } from "../state/read-harvest.ts"
import { readReviewSync, writeReviewSync } from "../state/review-sync.ts"
import { clearLensState } from "../state/clear-lens.ts"
import { atomicWrite } from "../vault/atomic-write.ts"
import { briefRelativePath, briefStateName, lensRelativePath, noteRelativePath } from "../vault/note-path.ts"
import type { HarvestedPr } from "../model/harvested-pr.ts"
import { writeBriefMeta } from "./brief-meta.ts"
import { cleanupBriefMeta } from "./cleanup-brief-meta.ts"
import { contextDocument, diffLines, type ContextDocument, type DiffPointer } from "./context-document.ts"
import { processPr } from "./process-pr.ts"

/**
 * First seven characters of a commit id.
 */
function sha7(oid: string): string {
  return oid.slice(0, 7)
}

/**
 * Writes one scrubbed diff and returns its absolute path and line count.
 */
function writeDiff(
  fs: FileSystem.FileSystem,
  path: Path.Path,
  stateDir: string,
  name: string,
  text: string,
  scrub: (value: string) => string,
): Effect.Effect<{ readonly path: string; readonly lines: number }, VaultWriteError> {
  const target = path.join(stateDir, "briefs", name)
  const body = scrub(text)
  return atomicWrite(fs, path, target, body).pipe(Effect.as({ path: target, lines: diffLines(body) }))
}

/**
 * The diff from my last reviewed commit to head, plus the commits after that one.
 */
function sinceReview(
  client: GithubClient["Service"],
  fs: FileSystem.FileSystem,
  path: Path.Path,
  stateDir: string,
  record: PullRequestRecord,
  oid: string,
  scrub: (value: string) => string,
): Effect.Effect<ContextDocument["sinceMyLastReview"], HarvestError, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* () {
    const ref = { owner: record.owner, repo: record.repo, number: record.number }
    const compared = yield* client.fetchCompare(ref, oid, record.headSha)
    const name = briefStateName(record.owner, record.repo, record.number, `since-${sha7(oid)}.diff`)
    const diff = yield* writeDiff(fs, path, stateDir, name, compared.diff, scrub)
    const index = record.commits.findIndex((commit) => commit.oid === oid)
    const commits = index >= 0 ? record.commits.slice(index + 1) : record.commits
    return {
      commitOid: oid,
      commits: commits.map((commit) => ({ oid: commit.oid, message: commit.message.split("\n")[0] ?? "", date: commit.date })),
      files: compared.files.map((file) => ({ path: file.path, additions: file.additions, deletions: file.deletions })),
      diff,
    }
  })
}

/**
 * Runs the single-PR sync, writes diffs, and returns the context JSON. It does not move `lastSyncedAt`.
 */
export function runContext(config: HarvestConfig, ref: PrRef): Effect.Effect<
  ContextDocument,
  HarvestError,
  GithubClient | VaultLogger | FileSystem.FileSystem | Path.Path | CodeRemote | RepoQuery | IdentityListsService
> {
  return Effect.gen(function* () {
    const client = yield* GithubClient
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const scrub = yield* loadScrubber(config.patternsPath)
    const loaded = yield* readReviewSync(config.stateDir)
    if (loaded.resetLens) yield* clearLensState(config.stateDir)
    const stored = loaded.sync
    const login = yield* client.viewerLogin()
    const processed = yield* processPr({
      ref, login, ignore: config.ignoreLogins, vaultDir: config.vaultDir, stateDir: config.stateDir, scrub,
      previousHash: stored.hashes.get(prRefKey(ref)), previousSyncedAt: stored.lastSyncedAt,
    })
    if (processed.own) return yield* new OwnPrError({ message: `own PR: ${processed.key}` })
    yield* saveHash(config.stateDir, stored, processed.key, processed.hash, login)
    if (processed.record === null) return yield* new GithubApiError({ message: `pull request not found: ${prRefKey(ref)}`, status: 404 })
    return yield* finishContext(config, client, fs, path, scrub, login, processed.record, processed.doc)
  })
}

/**
 * Updates the hash for this pull request and leaves `lastSyncedAt` and `retry` as they were.
 */
function saveHash(
  stateDir: string,
  stored: { readonly lastSyncedAt: string | undefined; readonly login: string | undefined; readonly retry: ReadonlyMap<string, number>; readonly hashes: ReadonlyMap<string, string> },
  key: string,
  hash: string | undefined,
  login: string,
): Effect.Effect<void, VaultWriteError, FileSystem.FileSystem | Path.Path> {
  if (hash === undefined) return Effect.void
  const hashes = new Map(stored.hashes)
  hashes.set(key, hash)
  return writeReviewSync(stateDir, { ...stored, hashes, login: stored.login ?? login })
}

/**
 * The commit of my latest submitted review, or null when I have not reviewed.
 */
function latestReviewedOid(record: PullRequestRecord, login: string): string | null {
  const latest = [...record.reviews].filter((review) => isMe(review.author, login) && review.commitOid !== null)
    .sort((left, right) => (left.submittedAt ?? "").localeCompare(right.submittedAt ?? "")).at(-1)
  if (latest === undefined || latest.commitOid === null || latest.commitOid === undefined) return null
  return latest.commitOid
}

/**
 * The scrubbed diff from head, written under the briefs directory.
 */
function headDiff(
  client: GithubClient["Service"],
  fs: FileSystem.FileSystem,
  path: Path.Path,
  config: HarvestConfig,
  record: PullRequestRecord,
  scrub: (value: string) => string,
): Effect.Effect<DiffPointer, HarvestError, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* () {
    const ref = { owner: record.owner, repo: record.repo, number: record.number }
    const diffText = yield* client.fetchDiff(ref)
    const name = briefStateName(record.owner, record.repo, record.number, `${sha7(record.headSha)}.diff`)
    return yield* writeDiff(fs, path, config.stateDir, name, diffText, scrub)
  })
}

/**
 * The diff since my last review, or null when I have not reviewed.
 */
function sinceMine(
  client: GithubClient["Service"],
  fs: FileSystem.FileSystem,
  path: Path.Path,
  stateDir: string,
  record: PullRequestRecord,
  login: string,
  scrub: (value: string) => string,
): Effect.Effect<ContextDocument["sinceMyLastReview"], HarvestError, FileSystem.FileSystem | Path.Path> {
  const oid = latestReviewedOid(record, login)
  if (oid === null) return Effect.succeed(null)
  return sinceReview(client, fs, path, stateDir, record, oid, scrub)
}

/**
 * The lens path when that file exists, otherwise null.
 */
function existingLens(
  fs: FileSystem.FileSystem,
  path: Path.Path,
  vaultDir: string,
  owner: string,
  repo: string,
): Effect.Effect<string | null, VaultWriteError> {
  const lens = lensRelativePath(owner, repo)
  return fs.exists(path.join(vaultDir, ...lens.split("/"))).pipe(
    Effect.mapError((error) => new VaultWriteError({ message: error.message, path: lens })),
    Effect.map((exists) => exists ? lens : null),
  )
}

/**
 * The vault directory with symlinks resolved.
 */
function realVault(fs: FileSystem.FileSystem, vaultDir: string): Effect.Effect<string, VaultWriteError> {
  return fs.realPath(vaultDir).pipe(
    Effect.mapError((error) => new VaultWriteError({ message: error.message, path: vaultDir })),
  )
}

/**
 * Related notes and the absolute vault path, then the context JSON.
 */
function assembleContext(
  config: HarvestConfig,
  fs: FileSystem.FileSystem,
  path: Path.Path,
  login: string,
  record: PullRequestRecord,
  doc: HarvestedPr | null,
  diff: DiffPointer,
  since: ContextDocument["sinceMyLastReview"],
): Effect.Effect<ContextDocument, HarvestError, FileSystem.FileSystem | Path.Path | VaultLogger | CodeRemote | RepoQuery | IdentityListsService> {
  return Effect.gen(function* () {
    const docs = yield* readHarvestDocs(config.stateDir)
    const lensPath = yield* existingLens(fs, path, config.vaultDir, record.owner, record.repo)
    const vaultDir = yield* realVault(fs, config.vaultDir)
    const code = yield* codeFor(config, record)
    const extra = yield* loadContextMemory(config.vaultDir, record, docs, code.memoryScopes)
    yield* writeBriefMeta(fs, path, config.stateDir, record, code.code)
    return contextDocument({
      code: code.code,
      codeError: code.codeError,
      pr: record, login, ignore: config.ignoreLogins, vaultDir,
      notePath: noteRelativePath(record.owner, record.repo, record.number),
      briefPath: briefRelativePath(record.owner, record.repo, record.number),
      lensPath, diff, since,
      related: doc === null ? [] : rankRelated(doc, docs),
      ...extra,
    })
  })
}

/**
 * The worktree and the scope map for this pull request. A failure stays in `codeError`.
 */
function codeFor(
  config: HarvestConfig,
  record: PullRequestRecord,
): Effect.Effect<CodeResult, never, FileSystem.FileSystem | VaultLogger | CodeRemote | RepoQuery | IdentityListsService> {
  return syncCode({
    stateDir: config.stateDir,
    owner: record.owner,
    repo: record.repo,
    number: record.number,
    headSha: record.headSha,
    files: record.files.map((file) => file.path),
    idleDays: config.codeIdleDays,
    maxWorktrees: config.codeMaxWorktrees,
  })
}

/**
 * Diffs, related notes, and the absolute vault path.
 */
function finishContext(
  config: HarvestConfig,
  client: GithubClient["Service"],
  fs: FileSystem.FileSystem,
  path: Path.Path,
  scrub: (value: string) => string,
  login: string,
  record: PullRequestRecord,
  doc: HarvestedPr | null,
): Effect.Effect<ContextDocument, HarvestError, FileSystem.FileSystem | Path.Path | VaultLogger | CodeRemote | RepoQuery | IdentityListsService> {
  return Effect.gen(function* () {
    const diff = yield* headDiff(client, fs, path, config, record, scrub)
    const since = yield* sinceMine(client, fs, path, config.stateDir, record, login, scrub)
    const nowMs = yield* Clock.currentTimeMillis
    yield* cleanupDiffs(config.stateDir, nowMs)
    yield* cleanupBriefMeta(config.stateDir, nowMs)
    return yield* assembleContext(config, fs, path, login, record, doc, diff, since)
  })
}
