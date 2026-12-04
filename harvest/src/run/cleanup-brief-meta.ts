import { Effect, FileSystem, Option, Path, PlatformError } from "effect"
import { BRIEF_DIFF_MS } from "../constants.ts"
import { VaultWriteError } from "../errors/vault-write-error.ts"
import { namesOrNone } from "../fs/names-or-none.ts"

/**
 * Deletes brief meta files older than 14 days. A missing briefs directory is fine.
 */
export function cleanupBriefMeta(stateDir: string, nowMs: number): Effect.Effect<void, VaultWriteError, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const briefs = path.join(stateDir, "briefs")
    const owners = yield* names(fs, briefs)
    for (const owner of owners) yield* cleanOwner(fs, path, path.join(briefs, owner), nowMs)
  })
}

/**
 * Meta files directly inside one owner directory.
 */
function cleanOwner(
  fs: FileSystem.FileSystem,
  path: Path.Path,
  dir: string,
  nowMs: number,
): Effect.Effect<void, VaultWriteError> {
  return Effect.gen(function* () {
    for (const name of yield* names(fs, dir)) {
      if (!name.endsWith(".meta.json")) continue
      const file = path.join(dir, name)
      if (yield* older(fs, file, nowMs)) yield* removeFile(fs, file)
    }
  })
}

/**
 * Names in a directory, or none when it is missing or not a directory.
 */
function names(fs: FileSystem.FileSystem, dir: string): Effect.Effect<readonly string[], VaultWriteError> {
  return namesOrNone(fs, dir)
}

/**
 * True when the file's modification time is older than 14 days.
 */
function older(fs: FileSystem.FileSystem, file: string, nowMs: number): Effect.Effect<boolean, VaultWriteError> {
  return fs.stat(file).pipe(
    Effect.map((info) => Option.match(info.mtime, {
      onNone: () => false,
      onSome: (mtime) => nowMs - mtime.getTime() > BRIEF_DIFF_MS,
    })),
    Effect.catch((error) => gone(error) ? Effect.succeed(false) : Effect.fail(writeError(error, file))),
  )
}

/**
 * Removes one meta file. A file removed by a concurrent cleanup is fine.
 */
function removeFile(fs: FileSystem.FileSystem, file: string): Effect.Effect<void, VaultWriteError> {
  return fs.remove(file).pipe(Effect.catch((error) => gone(error) ? Effect.void : Effect.fail(writeError(error, file))))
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
