import { Effect } from "effect"
import type { FileSystem } from "effect/FileSystem"
import type { Path } from "effect/Path"
import type { PlatformError } from "effect/PlatformError"
import { randomUUID } from "node:crypto"
import { VaultWriteError } from "../errors/vault-write-error.ts"

/**
 * Maps a filesystem failure onto the vault exit.
 */
function vaultError(error: PlatformError, path: string): VaultWriteError {
  return new VaultWriteError({ message: error.message, path })
}

/**
 * Writes a file by creating a temp file in the same directory and renaming it over the target.
 */
export function atomicWrite(fs: FileSystem, path: Path, target: string, content: string): Effect.Effect<void, VaultWriteError> {
  return Effect.gen(function* () {
    const directory = path.dirname(target)
    yield* fs.makeDirectory(directory, { recursive: true }).pipe(Effect.mapError((error) => vaultError(error, directory)))
    const temporary = path.join(directory, `.${path.basename(target)}.${process.pid}.${randomUUID()}.tmp`)
    yield* fs.writeFileString(temporary, content).pipe(
      Effect.mapError((error) => vaultError(error, temporary)),
      Effect.tapError(() => fs.remove(temporary).pipe(Effect.ignore)),
    )
    yield* fs.rename(temporary, target).pipe(
      Effect.mapError((error) => vaultError(error, target)),
      Effect.tapError(() => fs.remove(temporary).pipe(Effect.ignore)),
    )
  })
}
