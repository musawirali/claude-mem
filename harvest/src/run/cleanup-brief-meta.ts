import { Effect, FileSystem, Option, Path, PlatformError } from "effect"
import { BRIEF_DIFF_MS } from "../constants.ts"
import { VaultWriteError } from "../errors/vault-write-error.ts"
import { namesOrNone } from "../fs/names-or-none.ts"
import { isRealDirectory, realOwnerNames } from "../fs/real-owner.ts"
import { removeInside } from "../fs/remove-inside.ts"

/**
 * Deletes brief meta files older than 14 days under `<state>/briefs/<owner>/`.
 * A symlink owner is not entered. A missing briefs directory is fine.
 */
export function cleanupBriefMeta(stateDir: string, nowMs: number): Effect.Effect<void, VaultWriteError, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const briefs = path.join(stateDir, "briefs")
    if (!(yield* isRealDirectory(briefs))) return
    for (const owner of yield* realOwnerNames(briefs)) {
      yield* cleanOwner(fs, path, stateDir, path.join(briefs, owner), nowMs)
    }
  })
}

/**
 * Stale `.meta.json` files directly inside one real owner directory.
 */
function cleanOwner(
  fs: FileSystem.FileSystem,
  path: Path.Path,
  stateDir: string,
  dir: string,
  nowMs: number,
): Effect.Effect<void, VaultWriteError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    for (const name of yield* namesOrNone(fs, dir)) {
      if (!name.endsWith(".meta.json")) continue
      const file = path.join(dir, name)
      if (yield* older(fs, file, nowMs)) yield* removeMeta(stateDir, file)
    }
  })
}

/**
 * True when a regular file is older than 14 days. A symlink or a missing file is not.
 */
function older(fs: FileSystem.FileSystem, file: string, nowMs: number): Effect.Effect<boolean, VaultWriteError> {
  return Effect.gen(function* () {
    const info = yield* fs.lstat(file).pipe(Effect.catch((error) => gone(error) ? Effect.succeed(undefined) : Effect.fail(writeError(error, file))))
    if (info === undefined || info.type !== "File") return false
    return Option.match(info.mtime, {
      onNone: () => false,
      onSome: (mtime) => nowMs - mtime.getTime() > BRIEF_DIFF_MS,
    })
  })
}

/**
 * Removes one meta file when its real path stays inside the state directory.
 */
function removeMeta(stateDir: string, file: string): Effect.Effect<void, VaultWriteError, FileSystem.FileSystem> {
  return removeInside(stateDir, file).pipe(Effect.mapError((error) => writeError(error, file)), Effect.asVoid)
}

/**
 * True when the path disappeared between the listing and this call.
 */
function gone(error: PlatformError.PlatformError): boolean {
  return error.reason._tag === "NotFound"
}

/**
 * A platform failure other than a missing file.
 */
function writeError(error: PlatformError.PlatformError, file: string): VaultWriteError {
  return new VaultWriteError({ message: error.message, path: file })
}
