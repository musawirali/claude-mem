import { Effect, FileSystem, Path, PlatformError } from "effect"
import { VaultWriteError } from "../errors/vault-write-error.ts"
import { namesOrNone } from "../fs/names-or-none.ts"
import { isOwnerDir, isRealDirectory } from "../fs/real-owner.ts"
import { removeInside } from "../fs/remove-inside.ts"

const LENS_DIR = "lens"
const PENDING_FILE = "pending.txt"
const ATTEMPTS_FILE = "attempts.json"

/**
 * Deletes pending.txt, attempts.json, and leftover batch files in `<state>/lens`
 * and one real owner directory down. A symlink is not followed. A missing lens directory is fine.
 */
export function clearLensState(stateDir: string): Effect.Effect<void, VaultWriteError, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const lens = path.join(stateDir, LENS_DIR)
    if (!(yield* isRealDirectory(lens))) return
    for (const name of yield* namesOrNone(fs, lens)) {
      yield* clearEntry(fs, stateDir, lens, name)
    }
  })
}

/**
 * One lens entry. Root bookkeeping is deleted in place. Only a real owner directory is entered.
 */
function clearEntry(
  fs: FileSystem.FileSystem,
  stateDir: string,
  lens: string,
  name: string,
): Effect.Effect<void, VaultWriteError, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* () {
    const path = yield* Path.Path
    const full = path.join(lens, name)
    if (isRootState(name)) {
      yield* removeStateFile(stateDir, full)
      return
    }
    const info = yield* fs.lstat(full).pipe(Effect.option)
    if (info._tag !== "Some" || info.value.type !== "Directory" || !isOwnerDir(name)) return
    for (const child of yield* namesOrNone(fs, full)) {
      if (!isBatch(child)) continue
      yield* removeStateFile(stateDir, path.join(full, child))
    }
  })
}

/** True for the bookkeeping files and batch files that sit directly in `lens/`. */
function isRootState(name: string): boolean {
  return name === PENDING_FILE || name === ATTEMPTS_FILE || isBatch(name)
}

/** True for a classifier batch input or output file name. */
function isBatch(name: string): boolean {
  return name.endsWith(".in.json") || name.endsWith(".out.json")
}

/**
 * Removes one file when its real path stays inside `stateDir`.
 */
function removeStateFile(stateDir: string, file: string): Effect.Effect<void, VaultWriteError, FileSystem.FileSystem> {
  return removeInside(stateDir, file).pipe(Effect.mapError((error) => writeError(error, file)), Effect.asVoid)
}

/** A platform failure other than a missing file. */
function writeError(error: PlatformError.PlatformError, file: string): VaultWriteError {
  return new VaultWriteError({ message: error.message, path: file })
}
