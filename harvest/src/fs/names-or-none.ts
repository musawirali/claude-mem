import { Effect, FileSystem } from "effect"

/** The listing used when a directory is missing or cannot be read. */
const NO_NAMES: readonly string[] = []

/**
 * The entry names in `dir`, or none when it is missing or cannot be read.
 * For folders that may not exist yet, such as a vault folder or a cache owner folder.
 */
export function namesOrNone(fs: FileSystem.FileSystem, dir: string): Effect.Effect<readonly string[]> {
  return fs.readDirectory(dir).pipe(Effect.match({
    onFailure: () => NO_NAMES,
    onSuccess: (names): readonly string[] => names,
  }))
}
