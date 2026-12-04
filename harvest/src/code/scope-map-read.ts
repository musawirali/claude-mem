import { Effect, Exit, FileSystem, Schema } from "effect"
import { isSafePrName } from "../domain/pr-ref.ts"
import type { RepoLayout } from "../identity/layout.ts"
import { codeLayout } from "./code-layout.ts"
import { SCOPE_MAP_MAX_AGE_MS } from "./constants.ts"

const ScopeFile = Schema.Struct({
  sha: Schema.String,
  branch: Schema.String,
  builtAt: Schema.String,
  monorepo: Schema.Boolean,
  manifestDirs: Schema.Array(Schema.String),
})

/**
 * The scope map on disk, including one older than a day.
 * A pure file read: no git and no network. `lens apply` calls this.
 * Missing, invalid, or an unsafe owner or repo is null.
 */
export function readScopeMap(
  stateDir: string,
  owner: string,
  repo: string,
): Effect.Effect<RepoLayout | null, never, FileSystem.FileSystem> {
  const layout = codeLayout(stateDir, owner, repo)
  if (layout === null || !isSafePrName(owner) || !isSafePrName(repo)) return Effect.succeed(null)
  return readStored(layout.scopeFile)
}

/**
 * A layout whose file is younger than a day. Anything else is a miss.
 */
export function readFresh(file: string, nowMs: number): Effect.Effect<RepoLayout | null, never, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const text = yield* readText(file)
    if (text === undefined) return null
    const decoded = decodeScopeFile(text)
    if (decoded === null || !isFresh(decoded.builtAt, nowMs)) return null
    return { monorepo: decoded.monorepo, manifestDirs: new Set(decoded.manifestDirs) }
  })
}

/**
 * The layout in a scope file, whatever its age. Missing or invalid is null.
 */
function readStored(file: string): Effect.Effect<RepoLayout | null, never, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const text = yield* readText(file)
    if (text === undefined) return null
    const decoded = decodeScopeFile(text)
    if (decoded === null) return null
    return { monorepo: decoded.monorepo, manifestDirs: new Set(decoded.manifestDirs) }
  })
}

/**
 * The file text, or undefined when it cannot be read.
 */
function readText(file: string): Effect.Effect<string | undefined, never, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    return yield* fs.readFileString(file).pipe(Effect.match({ onFailure: () => undefined, onSuccess: (value) => value }))
  })
}

/**
 * The scope file when it matches the schema.
 */
function decodeScopeFile(text: string): {
  readonly builtAt: string
  readonly monorepo: boolean
  readonly manifestDirs: readonly string[]
} | null {
  const raw = parseJson(text)
  if (raw === undefined) return null
  const decoded = Schema.decodeUnknownExit(ScopeFile)(raw)
  if (Exit.isFailure(decoded)) return null
  return decoded.value
}

/**
 * JSON.parse at the decode boundary.
 */
function parseJson(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text)
    return value
  } catch {
    return undefined
  }
}

/**
 * True when `builtAt` is a time no older than one day.
 */
function isFresh(builtAt: string, nowMs: number): boolean {
  const parsed = Date.parse(builtAt)
  if (Number.isNaN(parsed)) return false
  return nowMs - parsed <= SCOPE_MAP_MAX_AGE_MS
}
