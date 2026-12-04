import path from "node:path"
import { Effect, FileSystem, PlatformError } from "effect"
import { isPathInside } from "./path-inside.ts"

/**
 * Deletes `file` when its real path is inside `root`.
 * A symlink whose target is outside `root` is left in place. A missing file is success.
 * Returns whether a directory entry was removed.
 */
export function removeInside(
  root: string,
  file: string,
): Effect.Effect<boolean, PlatformError.PlatformError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const info = yield* lstatOrMissing(fs, file)
    if (info === undefined) return false
    if (!(yield* targetInside(fs, root, file, info.type === "SymbolicLink"))) return false
    yield* fs.remove(file).pipe(Effect.catch((error) => missing(error) ? Effect.void : Effect.fail(error)))
    return true
  })
}

/**
 * `lstat`, or undefined when the path is already gone. Any other failure is returned.
 */
function lstatOrMissing(
  fs: FileSystem.FileSystem,
  file: string,
): Effect.Effect<FileSystem.File.Info | undefined, PlatformError.PlatformError> {
  return fs.lstat(file).pipe(Effect.catch((error) => missing(error) ? Effect.succeed(undefined) : Effect.fail(error)))
}

/**
 * True when the file may be deleted. An existing target must realpath inside `root`.
 * A dangling symlink may be removed when its lexical path is inside `root`.
 */
function targetInside(
  fs: FileSystem.FileSystem,
  root: string,
  file: string,
  danglingAllowed: boolean,
): Effect.Effect<boolean, PlatformError.PlatformError> {
  return Effect.gen(function* () {
    const rootReal = yield* fs.realPath(root).pipe(Effect.option)
    const real = yield* fs.realPath(file).pipe(Effect.option)
    if (real._tag === "Some") {
      return rootReal._tag === "Some" && isPathInside(rootReal.value, real.value)
    }
    return danglingAllowed && isPathInside(path.resolve(root), path.resolve(file))
  })
}

/** True when the path disappeared between the check and the delete. */
function missing(error: PlatformError.PlatformError): boolean {
  return error.reason._tag === "NotFound"
}
