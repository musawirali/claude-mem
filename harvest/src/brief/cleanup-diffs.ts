import { Effect, FileSystem, Option, Path, PlatformError } from "effect"
import { VaultWriteError } from "../errors/vault-write-error.ts"
import { namesOrNone } from "../fs/names-or-none.ts"
import { isRealDirectory, realOwnerNames } from "../fs/real-owner.ts"
import { removeInside } from "../fs/remove-inside.ts"
import { staleDiffNames } from "./stale-diffs.ts"

/**
 * Deletes brief diffs older than 14 days under `<state>/briefs/<owner>/`.
 * Files directly in `briefs/` are the old layout and are ignored.
 */
export function cleanupDiffs(stateDir: string, nowMs: number): Effect.Effect<void, VaultWriteError, FileSystem.FileSystem | Path.Path> {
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
 * Stale `.diff` files directly inside one owner directory.
 */
function cleanOwner(
  fs: FileSystem.FileSystem,
  path: Path.Path,
  stateDir: string,
  dir: string,
  nowMs: number,
): Effect.Effect<void, VaultWriteError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const files: { name: string; mtimeMs: number }[] = []
    for (const name of yield* namesOrNone(fs, dir)) {
      const stamped = yield* stampedFile(fs, path.join(dir, name), name, nowMs)
      if (stamped !== undefined) files.push(stamped)
    }
    for (const name of staleDiffNames(files, nowMs)) {
      yield* removeDiff(stateDir, path.join(dir, name))
    }
  })
}

/**
 * A regular file's name and mtime, or undefined for a symlink, a directory, or a missing path.
 */
function stampedFile(
  fs: FileSystem.FileSystem,
  file: string,
  name: string,
  nowMs: number,
): Effect.Effect<{ readonly name: string; readonly mtimeMs: number } | undefined, VaultWriteError> {
  return Effect.gen(function* () {
    const info = yield* fs.lstat(file).pipe(Effect.catch((error) => gone(error) ? Effect.succeed(undefined) : Effect.fail(writeError(error, file))))
    if (info === undefined || info.type !== "File") return undefined
    return { name, mtimeMs: Option.match(info.mtime, { onNone: () => nowMs, onSome: (date) => date.getTime() }) }
  })
}

/**
 * Removes one diff when its real path stays inside the state directory.
 */
function removeDiff(stateDir: string, file: string): Effect.Effect<void, VaultWriteError, FileSystem.FileSystem> {
  return removeInside(stateDir, file).pipe(Effect.mapError((error) => writeError(error, file)), Effect.asVoid)
}

/** True when the path disappeared between the listing and this call. */
function gone(error: PlatformError.PlatformError): boolean {
  return error.reason._tag === "NotFound"
}

/** A platform failure other than a missing file. */
function writeError(error: PlatformError.PlatformError, file: string): VaultWriteError {
  return new VaultWriteError({ message: error.message, path: file })
}
