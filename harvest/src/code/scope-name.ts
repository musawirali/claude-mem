import path from "node:path"
import { Effect, Exit, FileSystem, Schema } from "effect"

const PackageName = Schema.Struct({
  name: Schema.optional(Schema.String),
})

/**
 * The `name` in package.json, or the folder basename, or the repo name at the root.
 */
export function scopeName(
  root: string,
  scope: string,
  repo: string,
): Effect.Effect<string, never, FileSystem.FileSystem> {
  const file = path.join(scope.length === 0 ? root : path.join(root, scope), "package.json")
  return readPackageName(file).pipe(Effect.map((name) => name ?? fallbackName(scope, repo)))
}

/**
 * The folder's last segment. The root scope uses the repo name.
 */
function fallbackName(scope: string, repo: string): string {
  if (scope.length === 0) return repo
  const parts = scope.split("/")
  return parts[parts.length - 1] ?? repo
}

/**
 * A non-empty `name` string, or undefined when the file is missing or not a package.
 */
function readPackageName(file: string): Effect.Effect<string | undefined, never, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const exists = yield* fs.exists(file).pipe(Effect.match({ onFailure: () => false, onSuccess: (value) => value }))
    if (!exists) return undefined
    const text = yield* fs.readFileString(file).pipe(Effect.match({ onFailure: () => "", onSuccess: (value) => value }))
    return nameFrom(text)
  })
}

/**
 * The package name when the JSON has one.
 */
function nameFrom(text: string): string | undefined {
  const raw = parseJson(text)
  if (raw === undefined) return undefined
  const decoded = Schema.decodeUnknownExit(PackageName)(raw)
  if (Exit.isFailure(decoded)) return undefined
  const name = decoded.value.name
  if (name === undefined) return undefined
  const trimmed = name.trim()
  return trimmed.length === 0 ? undefined : trimmed
}

/**
 * JSON.parse at the decode boundary. Invalid JSON is undefined.
 */
function parseJson(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text)
    return value
  } catch {
    return undefined
  }
}
