import { Effect, FileSystem, Option, Path } from "effect"
import { prRefKey, type PrRef } from "../domain/pr-ref.ts"
import type { PullRequestRecord } from "../domain/pull-request-record.ts"
import type { GhUnavailableError } from "../errors/gh-unavailable-error.ts"
import type { GithubApiError } from "../errors/github-api-error.ts"
import { VaultWriteError } from "../errors/vault-write-error.ts"
import { GithubClient } from "../github/github-client.ts"
import { isMe } from "../github/is-me.ts"
import type { HarvestedPr } from "../model/harvested-pr.ts"
import { buildHarvested } from "../model/build-harvested.ts"
import { learningHash } from "../model/learning-hash.ts"
import { renderHarvested } from "../note/render-harvested.ts"
import { VaultLogger } from "../log/vault-logger.ts"
import { briefRelativePath } from "../vault/note-path.ts"
import { writePull } from "../vault/write-pull.ts"

/** What one pull request contributed to the summary. */
export interface ProcessedPr {
  readonly key: string
  readonly skipped: boolean
  readonly changed: boolean
  readonly hash: string | undefined
  readonly record: PullRequestRecord | null
  readonly doc: HarvestedPr | null
  readonly own: boolean
}

/** Inputs for fetching and writing one pull request. */
interface ProcessInput {
  readonly ref: PrRef
  readonly login: string
  readonly ignore: ReadonlySet<string>
  readonly vaultDir: string
  readonly stateDir: string
  readonly scrub: (text: string) => string
  readonly previousHash: string | undefined
  readonly previousSyncedAt: string | undefined
}

/** Services one pull request needs. Captured so the later steps stay short. */
interface ProcessServices {
  readonly client: GithubClient["Service"]
  readonly fs: FileSystem.FileSystem
  readonly path: Path.Path
  readonly logger: VaultLogger["Service"]
}

/**
 * Milliseconds of a brief file, or null when it is absent.
 */
function briefModified(fs: FileSystem.FileSystem, target: string): Effect.Effect<number | null, VaultWriteError> {
  return Effect.gen(function* () {
    const exists = yield* fs.exists(target).pipe(
      Effect.mapError((error) => new VaultWriteError({ message: error.message, path: target })),
    )
    if (!exists) return null
    const info = yield* fs.stat(target).pipe(
      Effect.mapError((error) => new VaultWriteError({ message: error.message, path: target })),
    )
    return Option.match(info.mtime, { onNone: () => null, onSome: (date) => date.getTime() })
  })
}

/**
 * The four services the fetch and the write share.
 */
function processServices(): Effect.Effect<ProcessServices, never, GithubClient | FileSystem.FileSystem | Path.Path | VaultLogger> {
  return Effect.gen(function* () {
    return {
      client: yield* GithubClient,
      fs: yield* FileSystem.FileSystem,
      path: yield* Path.Path,
      logger: yield* VaultLogger,
    }
  })
}

/**
 * The pull request, or null when GitHub says it is gone.
 */
function fetchOrMissing(
  client: GithubClient["Service"],
  ref: PrRef,
): Effect.Effect<PullRequestRecord | null, GithubApiError | GhUnavailableError> {
  return client.fetchPullRequest(ref).pipe(Effect.catchTag("PullRequestNotFound", () => Effect.succeed(null)))
}

/**
 * A skip row. `record` is set when the pull request existed but I left nothing in it.
 */
function skipped(key: string, record: PullRequestRecord | null, logger: VaultLogger["Service"], reason: string): Effect.Effect<ProcessedPr> {
  return logger.log(`skip ${reason} ${key}`).pipe(Effect.as({
    key,
    skipped: true,
    changed: false,
    hash: undefined,
    record,
    doc: null,
    own: false,
  }))
}

/**
 * True when this pull request was opened by the logged-in user. Login case does not matter.
 */
function isOwnPr(record: PullRequestRecord, login: string): boolean {
  return isMe({ login: record.authorLogin, typename: "User" }, login)
}

/**
 * Skips a pull request I opened. Nothing is written, and the hash is left untouched.
 */
function skipOwn(key: string, logger: VaultLogger["Service"]): Effect.Effect<ProcessedPr> {
  return logger.log(`skip ${key} own PR`).pipe(Effect.as({
    key,
    skipped: true,
    changed: false,
    hash: undefined,
    record: null,
    doc: null,
    own: true,
  }))
}

/**
 * True when the learning input or the brief file changed since the last sync.
 */
function learningChanged(hash: string, previousHash: string | undefined, modified: number | null, previousSyncedAt: string | undefined): boolean {
  const previous = previousSyncedAt === undefined ? Number.NaN : Date.parse(previousSyncedAt)
  const briefChanged = modified !== null && !Number.isNaN(previous) && modified > previous
  return hash !== previousHash || briefChanged
}

/**
 * Writes the note and the JSON, then reports whether the learning input changed.
 */
function storePr(
  input: ProcessInput,
  services: ProcessServices,
  key: string,
  record: PullRequestRecord,
  doc: HarvestedPr,
): Effect.Effect<ProcessedPr, VaultWriteError, FileSystem.FileSystem | Path.Path | VaultLogger> {
  return Effect.gen(function* () {
    const briefPath = services.path.join(input.vaultDir, ...briefRelativePath(record.owner, record.repo, record.number).split("/"))
    const modified = yield* briefModified(services.fs, briefPath)
    const hash = learningHash(doc)
    const changed = learningChanged(hash, input.previousHash, modified, input.previousSyncedAt)
    yield* writePull(services.fs, services.path, input.vaultDir, input.stateDir, doc, renderHarvested(doc, modified !== null))
    yield* services.logger.log(`${changed ? "changed" : "unchanged"} ${key}`)
    return { key, skipped: false, changed, hash, record, doc, own: false }
  })
}

/**
 * Fetches one pull request, writes its note and JSON when I took part, and says whether the learning input changed.
 * A missing pull request is a skip. Write and GitHub failures propagate.
 */
export function processPr(input: ProcessInput): Effect.Effect<
  ProcessedPr,
  GithubApiError | GhUnavailableError | VaultWriteError,
  GithubClient | FileSystem.FileSystem | Path.Path | VaultLogger
> {
  return Effect.gen(function* () {
    const services = yield* processServices()
    const key = prRefKey(input.ref)
    const record = yield* fetchOrMissing(services.client, input.ref)
    if (record === null) return yield* skipped(key, null, services.logger, "missing")
    if (isOwnPr(record, input.login)) return yield* skipOwn(key, services.logger)
    const doc = buildHarvested(record, input.login, input.ignore, input.scrub)
    if (doc === null) return yield* skipped(key, record, services.logger, "empty")
    return yield* storePr(input, services, key, record, doc)
  })
}
