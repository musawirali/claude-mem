import path from "node:path"
import { Effect, FileSystem } from "effect"
import { repoKey } from "../identity/repo-key.ts"

/**
 * True when `name` is one canonical owner segment. `.`, `..`, and empty are not.
 */
export function isOwnerDir(name: string): boolean {
  return name.length > 0 && repoKey(name) === name
}

/**
 * True when `dir` is a real directory. A symlink, even to a directory, is false.
 */
export function isRealDirectory(dir: string): Effect.Effect<boolean, never, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    return yield* lstatDirectory(fs, dir)
  })
}

/**
 * Child directory names that are real directories and owner segments.
 * A symlink is skipped even when its target is a directory.
 */
export function realOwnerNames(dir: string): Effect.Effect<readonly string[], never, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const entries = yield* fs.readDirectoryEntries(dir).pipe(Effect.match({
      onFailure: (): readonly FileSystem.DirectoryEntry[] => [],
      onSuccess: (value) => value,
    }))
    const names: string[] = []
    for (const entry of entries) {
      if (yield* ownerEntry(fs, dir, entry)) names.push(entry.name)
    }
    return names
  })
}

/**
 * True when this listing entry is a real owner directory. Symlinks are not.
 */
function ownerEntry(
  fs: FileSystem.FileSystem,
  dir: string,
  entry: FileSystem.DirectoryEntry,
): Effect.Effect<boolean> {
  if (!isOwnerDir(entry.name) || entry.type === "SymbolicLink") return Effect.succeed(false)
  if (entry.type === "Directory") return Effect.succeed(true)
  if (entry.type !== "Unknown") return Effect.succeed(false)
  return lstatDirectory(fs, path.join(dir, entry.name))
}

/**
 * True when `lstat` says `file` is a directory. A symlink is not, and a missing path is not.
 */
function lstatDirectory(fs: FileSystem.FileSystem, file: string): Effect.Effect<boolean> {
  return fs.lstat(file).pipe(Effect.match({
    onFailure: () => false,
    onSuccess: (info) => info.type === "Directory",
  }))
}
