import { Context, Effect, FileSystem, Layer, Path } from "effect"
import { VaultLogger } from "../log/vault-logger.ts"
import { LISTS_MISSING, MANIFESTS_FILE, MARKERS_FILE } from "./constants.ts"
import { findSharedDir } from "./shared-dir.ts"

/** Marker and manifest file names. Both empty means the lists were missing or blank. */
export interface IdentityLists {
  readonly markers: ReadonlySet<string>
  readonly manifests: ReadonlySet<string>
}

/**
 * The shared marker and manifest names for this process.
 * The live layer loads them once and logs a missing file once.
 */
export class IdentityListsService extends Context.Service<
  IdentityListsService,
  IdentityLists
>()("harvest/IdentityLists") {}

/**
 * True when at least one list has a name. Two empty sets are the missing-file result,
 * and a layout built from them stays at repo level.
 */
export function listsReady(lists: IdentityLists): boolean {
  return lists.markers.size > 0 || lists.manifests.size > 0
}

/**
 * Names from a shared list. Blank lines and lines whose first non-space character is `#` are skipped.
 */
export function parseNameList(text: string): ReadonlySet<string> {
  const names = new Set<string>()
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.trim()
    if (line === "" || line.startsWith("#")) continue
    names.add(line)
  }
  return names
}

/**
 * Loads the two shared lists from a directory. A missing or unreadable file
 * yields empty sets and one ERROR line through `VaultLogger`.
 */
export function loadIdentityListsFrom(
  dir: string,
): Effect.Effect<IdentityLists, never, FileSystem.FileSystem | Path.Path | VaultLogger> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const markers = yield* readText(fs, path.join(dir, MARKERS_FILE))
    const manifests = yield* readText(fs, path.join(dir, MANIFESTS_FILE))
    if (markers === undefined || manifests === undefined) return yield* missingLists()
    return { markers: parseNameList(markers), manifests: parseNameList(manifests) }
  })
}

/**
 * Loads the lists beside the bundle (`<harvest.mjs>/../shared`) or from the source tree.
 * A missing file yields empty sets and one ERROR line through `VaultLogger`.
 */
export const loadIdentityLists: Effect.Effect<
  IdentityLists,
  never,
  FileSystem.FileSystem | Path.Path | VaultLogger
> = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const dir = yield* findSharedDir(fs, path)
  if (dir === undefined) return yield* missingLists()
  return yield* loadIdentityListsFrom(dir)
})

/**
 * Loads the shared lists once for the process. A missing file is logged once.
 */
export const IdentityListsLive: Layer.Layer<
  IdentityListsService,
  never,
  FileSystem.FileSystem | Path.Path | VaultLogger
> = Layer.effect(IdentityListsService, loadIdentityLists)

/**
 * Empty lists, and one ERROR through `VaultLogger`. Callers treat every path as repo level.
 */
function missingLists(): Effect.Effect<IdentityLists, never, VaultLogger> {
  return Effect.gen(function* () {
    const logger = yield* VaultLogger
    yield* logger.log(LISTS_MISSING)
    return emptyLists()
  })
}

/**
 * Fresh empty sets. A shared singleton would let a caller mutate the cache.
 */
function emptyLists(): IdentityLists {
  return { markers: new Set<string>(), manifests: new Set<string>() }
}

/**
 * File text, or undefined when the file is missing or unreadable.
 */
function readText(fs: FileSystem.FileSystem, file: string): Effect.Effect<string | undefined, never> {
  return fs.readFileString(file).pipe(Effect.catch(() => Effect.succeed(undefined)))
}
