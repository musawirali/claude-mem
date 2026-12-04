import { Effect, FileSystem, Option, Path } from "effect"
import { VaultWriteError } from "../errors/vault-write-error.ts"
import { staleDiffNames } from "./stale-diffs.ts"

/**
 * Deletes brief diffs older than 14 days. A missing briefs directory is fine.
 */
export function cleanupDiffs(stateDir: string, nowMs: number): Effect.Effect<void, VaultWriteError, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = path.join(stateDir, "briefs")
    const exists = yield* fs.exists(directory).pipe(
      Effect.mapError((error) => new VaultWriteError({ message: error.message, path: directory })),
    )
    if (!exists) return
    const names = yield* fs.readDirectory(directory).pipe(
      Effect.mapError((error) => new VaultWriteError({ message: error.message, path: directory })),
    )
    const files: { name: string; mtimeMs: number }[] = []
    for (const name of names) {
      const info = yield* fs.stat(path.join(directory, name)).pipe(
        Effect.mapError((error) => new VaultWriteError({ message: error.message, path: name })),
      )
      const mtimeMs = Option.match(info.mtime, { onNone: () => nowMs, onSome: (date) => date.getTime() })
      files.push({ name, mtimeMs })
    }
    for (const name of staleDiffNames(files, nowMs)) {
      yield* fs.remove(path.join(directory, name)).pipe(
        Effect.mapError((error) => new VaultWriteError({ message: error.message, path: name })),
      )
    }
  })
}
