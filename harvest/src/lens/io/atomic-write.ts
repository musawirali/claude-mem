import { randomBytes } from "node:crypto"
import path from "node:path"
import { Effect, FileSystem, PlatformError } from "effect"
import { TEMP_SUFFIX_BYTES } from "../constants.ts"
import { writeError } from "../errors.ts"
import { logError, logEvent } from "../log.ts"

/**
 * Writes a file by creating a temporary sibling and renaming it into place.
 * The rename is atomic on the same filesystem, which is the contract's write rule.
 */
export const atomicWrite = (destination: string, contents: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const directory = path.dirname(destination)
    yield* logEvent(`write ${destination}`)
    yield* run(directory, fs.makeDirectory(directory, { recursive: true }))
    const temporary = path.join(directory, hiddenTemp(destination))
    yield* run(temporary, fs.writeFileString(temporary, contents))
    yield* renameOver(fs, temporary, destination)
  })

/** Renames the temp file into place and deletes the temp file if the rename fails. */
const renameOver = (fs: FileSystem.FileSystem, temporary: string, destination: string) =>
  Effect.matchEffect(fs.rename(temporary, destination), {
    onFailure: (error) => cleanup(fs, temporary, destination, error),
    onSuccess: () => Effect.void,
  })

/** Removes the temp file, then fails the original rename error. */
const cleanup = (
  fs: FileSystem.FileSystem,
  temporary: string,
  destination: string,
  error: PlatformError.PlatformError,
) =>
  fs.remove(temporary).pipe(
    Effect.ignore,
    Effect.andThen(logError(`${destination}: ${error.message}`)),
    Effect.andThen(Effect.fail(writeError(error.message, destination))),
  )

/** Logs a filesystem failure and fails with exit 5. */
const run = <A>(file: string, effect: Effect.Effect<A, PlatformError.PlatformError, FileSystem.FileSystem>) =>
  Effect.matchEffect(effect, {
    onFailure: (error) => logError(`${file}: ${error.message}`).pipe(
      Effect.andThen(Effect.fail(writeError(error.message, file))),
    ),
    onSuccess: (value) => Effect.succeed(value),
  })

/** A temporary name in the destination's directory. */
const hiddenTemp = (destination: string): string =>
  `.${path.basename(destination)}.${process.pid}.${randomBytes(TEMP_SUFFIX_BYTES).toString("hex")}.tmp`

/** Removes a file when it exists. A missing file is success. */
export const removeIfPresent = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const exists = yield* run(file, fs.exists(file))
    if (!exists) {
      return
    }
    yield* logEvent(`remove ${file}`)
    yield* run(file, fs.remove(file))
  })
