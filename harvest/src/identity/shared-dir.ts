import { Effect, FileSystem, Path } from "effect"
import { MANIFESTS_FILE, MARKERS_FILE, SHARED_DIR } from "./constants.ts"

/** How many parents of this file to climb when looking for `plugin/shared`. */
const PARENT_STEPS = 4

/**
 * The shared directory for this process. The bundle looks at `../shared`.
 * A source checkout looks at `plugin/shared` a few parents up. Undefined when neither is there.
 */
export function findSharedDir(
  fs: FileSystem.FileSystem,
  path: Path.Path,
): Effect.Effect<string | undefined, never> {
  return Effect.gen(function* () {
    const moduleDir = yield* moduleDirectory(path)
    if (moduleDir === "") return undefined
    for (const dir of candidateDirs(path, moduleDir)) {
      if (yield* bothPresent(fs, path, dir)) return dir
    }
    return undefined
  })
}

/**
 * Directory containing this module. Empty when the file URL cannot be turned into a path.
 */
function moduleDirectory(path: Path.Path): Effect.Effect<string, never> {
  return path.fromFileUrl(new URL(import.meta.url)).pipe(
    Effect.map((file) => path.dirname(file)),
    Effect.catch(() => Effect.succeed("")),
  )
}

/**
 * Bundle path first, then `plugin/shared` walked from this file. Order matters:
 * a bundle's `import.meta.url` is the bundle, and `../shared` is the real list.
 */
function candidateDirs(path: Path.Path, moduleDir: string): readonly string[] {
  const found = [path.join(moduleDir, "..", SHARED_DIR)]
  let dir = moduleDir
  for (let step = 0; step < PARENT_STEPS; step++) {
    found.push(path.join(dir, "plugin", SHARED_DIR))
    dir = path.dirname(dir)
  }
  return found
}

/**
 * True when both list files exist. A missing file fails closed in the caller.
 */
function bothPresent(
  fs: FileSystem.FileSystem,
  path: Path.Path,
  dir: string,
): Effect.Effect<boolean, never> {
  return Effect.gen(function* () {
    const markers = yield* exists(fs, path.join(dir, MARKERS_FILE))
    if (!markers) return false
    return yield* exists(fs, path.join(dir, MANIFESTS_FILE))
  })
}

/**
 * True when the path exists. An unreadable path counts as absent.
 */
function exists(fs: FileSystem.FileSystem, file: string): Effect.Effect<boolean, never> {
  return fs.exists(file).pipe(Effect.catch(() => Effect.succeed(false)))
}
