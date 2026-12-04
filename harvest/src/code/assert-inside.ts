import path from "node:path"
import { Effect, FileSystem, PlatformError } from "effect"
import { GIT_PATH_REFUSED } from "./constants.ts"
import { codeFailure, type CodeError } from "./code-error.ts"
import { isInsideCache } from "./inside-cache.ts"

/**
 * Refuses a path whose real location is outside the cache.
 * A dangling symlink is refused. An existing symlink is judged by its real path.
 * A missing leaf that is not a symlink is judged by its nearest existing parent.
 */
export function assertInside(
  cacheRoot: string,
  targets: readonly string[],
): Effect.Effect<void, CodeError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    for (const target of targets) yield* assertOne(cacheRoot, target)
  })
}

/**
 * One path. An existing path that cannot be resolved is refused.
 */
function assertOne(
  cacheRoot: string,
  candidate: string,
): Effect.Effect<void, CodeError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const root = yield* realOrLexical(fs, cacheRoot)
    const target = yield* realCandidate(fs, root, candidate)
    if (!isInsideCache(root, target)) return yield* codeFailure(GIT_PATH_REFUSED)
  })
}

/**
 * The real cache root, or the lexical path when that directory is not created yet.
 */
function realOrLexical(fs: FileSystem.FileSystem, candidate: string): Effect.Effect<string> {
  return fs.realPath(candidate).pipe(Effect.catch(() => Effect.succeed(path.resolve(candidate))))
}

/**
 * `lstat` first. A dangling symlink is refused. An existing symlink is judged by `realpath`.
 * A missing path that is not a symlink uses the parent's real path plus the final name.
 */
function realCandidate(
  fs: FileSystem.FileSystem,
  root: string,
  candidate: string,
): Effect.Effect<string, CodeError> {
  return Effect.gen(function* () {
    const info = yield* lstatOf(fs, candidate)
    if (info === undefined) return yield* missingLeaf(fs, root, candidate)
    if (info.type === "SymbolicLink") return yield* linked(fs, root, candidate)
    return yield* realExisting(fs, candidate)
  })
}

/**
 * The canonical target of a symlink that exists. A dangling symlink is refused.
 */
function linked(
  fs: FileSystem.FileSystem,
  root: string,
  candidate: string,
): Effect.Effect<string, CodeError> {
  return Effect.gen(function* () {
    const real = yield* fs.realPath(candidate).pipe(Effect.match({ onFailure: () => undefined, onSuccess: (value) => value }))
    if (real === undefined) return yield* codeFailure(GIT_PATH_REFUSED)
    return yield* inside(root, real)
  })
}

/**
 * The path when it is inside the cache.
 */
function inside(root: string, candidate: string): Effect.Effect<string, CodeError> {
  if (!isInsideCache(root, candidate)) return Effect.fail(codeFailure(GIT_PATH_REFUSED))
  return Effect.succeed(candidate)
}

/**
 * A path that `lstat` could not see, joined onto the real parent.
 */
function missingLeaf(
  fs: FileSystem.FileSystem,
  root: string,
  candidate: string,
): Effect.Effect<string, CodeError> {
  const parent = path.dirname(candidate)
  if (parent === candidate) return Effect.succeed(path.resolve(candidate))
  return Effect.gen(function* () {
    return path.join(yield* realCandidate(fs, root, parent), path.basename(candidate))
  })
}

/**
 * `lstat`, or undefined when the path is missing. Any other failure is a refusal.
 */
function lstatOf(
  fs: FileSystem.FileSystem,
  candidate: string,
): Effect.Effect<FileSystem.File.Info | undefined, CodeError> {
  return fs.lstat(candidate).pipe(Effect.catch((error) => missingStat(error)))
}

/**
 * Undefined for a missing path. Every other stat failure is refused.
 */
function missingStat(error: PlatformError.PlatformError): Effect.Effect<undefined, CodeError> {
  if (error.reason._tag === "NotFound") return Effect.succeed(undefined)
  return Effect.fail(codeFailure(GIT_PATH_REFUSED))
}

/**
 * The canonical path of a file that exists and is not a symlink.
 */
function realExisting(fs: FileSystem.FileSystem, candidate: string): Effect.Effect<string, CodeError> {
  return fs.realPath(candidate).pipe(Effect.mapError(() => codeFailure(GIT_PATH_REFUSED)))
}
