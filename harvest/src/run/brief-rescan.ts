import { Effect, FileSystem, Option, Path } from "effect"
import type { PrRef } from "../domain/pr-ref.ts"
import { prRefKey } from "../domain/pr-ref.ts"
import type { HarvestError } from "../errors/exit-code-for.ts"
import type { HarvestedPr } from "../model/harvested-pr.ts"
import { VaultLogger } from "../log/vault-logger.ts"
import { readHarvestDocs } from "../state/read-harvest.ts"
import { briefRelativePath } from "../vault/note-path.ts"

/**
 * Pull requests whose brief changed after the previous cursor. A full sync fetches these even when search missed them.
 * No cursor means there is nothing to compare, so the list is empty.
 */
export function briefRescans(
  vaultDir: string,
  stateDir: string,
  lastSyncedAt: string | undefined,
): Effect.Effect<readonly PrRef[], HarvestError, FileSystem.FileSystem | Path.Path | VaultLogger> {
  const previous = cursorMs(lastSyncedAt)
  if (previous === null) return Effect.succeed([])
  return Effect.gen(function* () {
    const docs = yield* readHarvestDocs(stateDir)
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const logger = yield* VaultLogger
    return yield* newerBriefs(docs, vaultDir, previous, fs, path, logger)
  })
}

/**
 * Milliseconds of a cursor, or null when it is missing or not a date.
 */
function cursorMs(lastSyncedAt: string | undefined): number | null {
  if (lastSyncedAt === undefined) return null
  const parsed = Date.parse(lastSyncedAt)
  return Number.isNaN(parsed) ? null : parsed
}

/**
 * Harvested pull requests whose brief file is newer than the cursor.
 */
function newerBriefs(
  docs: readonly HarvestedPr[],
  vaultDir: string,
  previous: number,
  fs: FileSystem.FileSystem,
  path: Path.Path,
  logger: VaultLogger["Service"],
): Effect.Effect<readonly PrRef[], HarvestError> {
  return Effect.gen(function* () {
    const refs: PrRef[] = []
    for (const doc of docs) {
      const ref = yield* rescanRef(doc, vaultDir, previous, fs, path, logger)
      if (ref !== null) refs.push(ref)
    }
    return refs
  })
}

/**
 * The ref when this brief is newer than the cursor, otherwise null.
 */
function rescanRef(
  doc: HarvestedPr,
  vaultDir: string,
  previous: number,
  fs: FileSystem.FileSystem,
  path: Path.Path,
  logger: VaultLogger["Service"],
): Effect.Effect<PrRef | null, HarvestError> {
  return Effect.gen(function* () {
    const ref = { owner: doc.owner, repo: doc.repo, number: doc.number }
    const modified = yield* briefMtime(fs, path, vaultDir, doc.owner, doc.repo, doc.number)
    if (modified === null || modified <= previous) return null
    yield* logger.log(`rescan ${prRefKey(ref)} brief`)
    return ref
  })
}

/**
 * Milliseconds of the brief file, or null when it is missing or cannot be read.
 */
function briefMtime(
  fs: FileSystem.FileSystem,
  path: Path.Path,
  vaultDir: string,
  owner: string,
  repo: string,
  number: number,
): Effect.Effect<number | null> {
  const target = path.join(vaultDir, ...briefRelativePath(owner, repo, number).split("/"))
  return Effect.gen(function* () {
    const exists = yield* fs.exists(target).pipe(Effect.catch(() => Effect.succeed(false)))
    if (!exists) return null
    const info = yield* fs.stat(target).pipe(Effect.catch(() => Effect.succeed(null)))
    if (info === null) return null
    return Option.match(info.mtime, { onNone: () => null, onSome: (date) => date.getTime() })
  })
}
