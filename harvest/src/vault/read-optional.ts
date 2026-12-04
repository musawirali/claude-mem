import { Effect } from "effect"
import type { FileSystem } from "effect/FileSystem"
import type { PlatformError } from "effect/PlatformError"
import { VaultWriteError } from "../errors/vault-write-error.ts"

/**
 * Reads a file. A missing file is null. Any other filesystem error fails the run.
 */
export function readOptional(fs: FileSystem, target: string): Effect.Effect<string | null, VaultWriteError> {
  return Effect.gen(function* () {
    const exists = yield* fs.exists(target).pipe(
      Effect.mapError((error: PlatformError) => new VaultWriteError({ message: error.message, path: target })),
    )
    if (!exists) return null
    return yield* fs.readFileString(target).pipe(
      Effect.mapError((error: PlatformError) => new VaultWriteError({ message: error.message, path: target })),
    )
  })
}
