import { Effect, FileSystem, PlatformError } from "effect"
import { invalid, writeError, type LensError } from "../errors.ts"
import { logError, logEvent } from "../log.ts"

/**
 * True when a platform failure is a missing path rather than a permission or disk error.
 */
export const isNotFound = (error: PlatformError.PlatformError): boolean =>
  error.reason._tag === "NotFound"

/**
 * Logs a platform failure and fails the effect. A missing required input is exit 2.
 * Every other platform failure is exit 5.
 */
const failLogged = (
  file: string,
  error: PlatformError.PlatformError,
  missingIsInvalid: boolean,
) => {
  const lensError = missingIsInvalid && isNotFound(error)
    ? invalid(`missing ${file}`, file)
    : writeError(error.message, file)
  return logError(`${file}: ${error.message}`).pipe(Effect.andThen(Effect.fail(lensError)))
}

/** Runs a filesystem effect, logging and translating its failure. */
const attempt = <A>(
  file: string,
  effect: Effect.Effect<A, PlatformError.PlatformError, FileSystem.FileSystem>,
  missingIsInvalid: boolean,
) =>
  Effect.matchEffect(effect, {
    onFailure: (error) => failLogged(file, error, missingIsInvalid),
    onSuccess: (value) => Effect.succeed(value),
  })

/** Reads a required text file, logging the attempt. */
export const readRequired = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    yield* logEvent(`read ${file}`)
    return yield* attempt(file, fs.readFileString(file), true)
  })

/**
 * Reads a file when it exists. A missing file is undefined, not an error.
 */
export const readOptional = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const exists = yield* attempt(file, fs.exists(file), false)
    if (!exists) {
      return undefined
    }
    yield* logEvent(`read ${file}`)
    return yield* attempt(file, fs.readFileString(file), false)
  })

/** Lists a directory. A missing directory is an empty list. */
export const readNames = (directory: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const exists = yield* attempt(directory, fs.exists(directory), false)
    if (!exists) {
      return []
    }
    yield* logEvent(`list ${directory}`)
    return yield* attempt(directory, fs.readDirectory(directory), false)
  })

/**
 * JSON.parse at the decode boundary. The return type is unknown; no assertion is applied.
 */
export const parseJson = (text: string, file: string): Effect.Effect<unknown, LensError> =>
  Effect.try({
    try: (): unknown => JSON.parse(text),
    catch: (error) => invalid(`invalid JSON in ${file}: ${caughtText(error)}`, file),
  })

/** A caught throw, rendered without assuming it is an Error. */
const caughtText = (error: unknown): string =>
  error instanceof Error ? error.message : "not JSON"

/** Reads and parses a required JSON file. */
export const readJson = (file: string) =>
  Effect.gen(function* () {
    const text = yield* readRequired(file)
    return yield* parseJson(text, file)
  })

/** Reads and parses JSON when the file exists. */
export const readJsonOptional = (file: string) =>
  Effect.gen(function* () {
    const text = yield* readOptional(file)
    if (text === undefined) {
      return undefined
    }
    return yield* parseJson(text, file)
  })
