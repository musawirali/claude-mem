import { Effect, FileSystem, Option } from "effect"
import { decodeLensDocument } from "../lens/decode-document.ts"
import { lensJsonFile } from "../lens/paths.ts"
import { VaultLogger } from "../log/vault-logger.ts"
import type { LensStamp } from "./context-fields.ts"

/**
 * Reads `review-lens.json` for one project key. A missing or unreadable file is null and is logged.
 */
export function readRepoLens(
  vaultDir: string,
  project: string,
): Effect.Effect<LensStamp | null, never, FileSystem.FileSystem | VaultLogger> {
  const file = lensJsonFile(vaultDir, project)
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const logger = yield* VaultLogger
    const text = yield* readLensText(fs, file)
    if (text === null) {
      yield* logger.log(`lens missing ${file}`)
      return null
    }
    const stamp = yield* decodeLens(text.text, text.mtimeMs)
    if (stamp === null) yield* logger.log(`lens unreadable ${file}`)
    return stamp
  })
}

/**
 * The file text and mtime, or null when the file is missing or cannot be read.
 */
function readLensText(
  fs: FileSystem.FileSystem,
  file: string,
): Effect.Effect<{ readonly text: string; readonly mtimeMs: number } | null> {
  return Effect.gen(function* () {
    const exists = yield* fs.exists(file).pipe(Effect.catch(() => Effect.succeed(false)))
    if (!exists) return null
    const text = yield* fs.readFileString(file).pipe(Effect.catch(() => Effect.succeed(null)))
    const info = yield* fs.stat(file).pipe(Effect.catch(() => Effect.succeed(null)))
    if (text === null || info === null) return null
    const mtimeMs = Option.match(info.mtime, { onNone: () => null, onSome: (date) => date.getTime() })
    if (mtimeMs === null) return null
    return { text, mtimeMs }
  })
}

/**
 * A decoded lens, or null when the JSON does not match the lens schema.
 */
function decodeLens(text: string, mtimeMs: number): Effect.Effect<LensStamp | null> {
  const parsed = parseLens(text)
  if (parsed === null) return Effect.succeed(null)
  return decodeLensDocument(parsed).pipe(
    Effect.map((document): LensStamp => ({ processed: document.processed, mtimeMs, document })),
    Effect.catch(() => Effect.succeed(null)),
  )
}

/**
 * JSON.parse that returns null instead of throwing. The value stays unknown.
 */
function parseLens(text: string): unknown | null {
  try {
    const value: unknown = JSON.parse(text)
    return value
  } catch {
    return null
  }
}
