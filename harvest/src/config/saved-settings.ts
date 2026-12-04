import { join } from "node:path"
import { Effect, FileSystem, PlatformError, Schema } from "effect"
import { CONFIG_FILE_NAME } from "../constants.ts"
import { BadArgumentsError } from "../errors/bad-arguments-error.ts"

/** Saved vault and org. An absent key is undefined. An empty string is a saved value. */
export interface SavedSettings {
  readonly vaultDir: string | undefined
  readonly org: string | undefined
}

/** No `config.json`, so neither setting was saved. */
const NO_SAVED_SETTINGS: SavedSettings = { vaultDir: undefined, org: undefined }

/** `JSON.parse` failed. */
const NOT_JSON = "config file is not valid JSON"

/** The file is not an object, or `vault_dir` / `github_org` is not a string. */
const NOT_SETTINGS = "config file must be a JSON object with string settings"

/** The path exists but could not be read. */
const UNREADABLE = "config file cannot be read"

/**
 * `config.json` shape. Both keys are optional strings. Other keys are ignored.
 */
const SavedSettingsFile = Schema.Struct({
  vault_dir: Schema.optionalKey(Schema.String),
  github_org: Schema.optionalKey(Schema.String),
})

/**
 * Reads `<stateDir>/config.json`. A missing file is no saved settings.
 * Invalid JSON, a non-object, or a non-string setting is exit 2 naming the file.
 */
export function readSavedSettings(
  stateDir: string,
): Effect.Effect<SavedSettings, BadArgumentsError, FileSystem.FileSystem> {
  const file = join(stateDir, CONFIG_FILE_NAME)
  return Effect.gen(function* () {
    const text = yield* readConfigText(file)
    if (text === undefined) return NO_SAVED_SETTINGS
    return yield* decodeSaved(text, file)
  })
}

/**
 * The file text, or undefined when the file is missing.
 */
function readConfigText(
  file: string,
): Effect.Effect<string | undefined, BadArgumentsError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    return yield* fs.readFileString(file).pipe(Effect.catch((error) => onReadError(file, error)))
  })
}

/**
 * A missing file is undefined. Any other read failure is exit 2 naming the file.
 */
function onReadError(
  file: string,
  error: PlatformError.PlatformError,
): Effect.Effect<string | undefined, BadArgumentsError> {
  if (error.reason._tag === "NotFound") return Effect.succeed(undefined)
  return Effect.fail(invalidConfig(file, UNREADABLE))
}

/**
 * Decodes the file. Invalid JSON or a rejected value is exit 2 naming the file.
 */
function decodeSaved(text: string, file: string): Effect.Effect<SavedSettings, BadArgumentsError> {
  return Effect.gen(function* () {
    const raw = yield* parseConfigJson(text, file)
    const decoded = yield* Schema.decodeUnknownEffect(SavedSettingsFile)(raw).pipe(
      Effect.mapError(() => invalidConfig(file, NOT_SETTINGS)),
    )
    return toSaved(decoded)
  })
}

/**
 * JSON.parse at the decode boundary. Invalid JSON is exit 2 naming the file.
 */
function parseConfigJson(text: string, file: string): Effect.Effect<unknown, BadArgumentsError> {
  return Effect.try({
    try: () => {
      const parsed: unknown = JSON.parse(text)
      return parsed
    },
    catch: () => invalidConfig(file, NOT_JSON),
  })
}

/**
 * Copies the two optional keys. A missing key stays undefined. An empty string is kept.
 */
function toSaved(decoded: typeof SavedSettingsFile.Type): SavedSettings {
  return {
    vaultDir: "vault_dir" in decoded ? decoded.vault_dir : undefined,
    org: "github_org" in decoded ? decoded.github_org : undefined,
  }
}

/**
 * Exit 2 for a config file that exists but cannot be used. The message names `file`.
 */
function invalidConfig(file: string, reason: string): BadArgumentsError {
  return new BadArgumentsError({ message: `${reason}: ${file}` })
}
