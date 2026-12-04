import { Effect, FileSystem, Path } from "effect"
import type { PlatformError } from "effect/PlatformError"
import { CARGO_TOML, PACKAGE_JSON } from "./constants.ts"
import { layoutFromPaths } from "./layout-from-paths.ts"
import type { RepoLayout } from "./layout.ts"
import type { IdentityLists } from "./lists.ts"
import { listRepoFiles } from "./list-files.ts"
import { normalizeRepoPath } from "./repo-path.ts"

/**
 * Layout of a checkout. Walks directories, skips ignored folders, and reads only
 * the root `package.json` and `Cargo.toml`.
 */
export function layoutOnDisk(
  root: string,
  lists: IdentityLists,
): Effect.Effect<RepoLayout, PlatformError, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const files = yield* listRepoFiles(fs, path, root)
    const packageJson = yield* readRegular(fs, path.join(root, PACKAGE_JSON))
    const cargo = yield* readRegular(fs, path.join(root, CARGO_TOML))
    return layoutFromPaths(files, (name: string) => rootText(name, packageJson, cargo), lists)
  })
}

/**
 * Layout from the ancestor folders of `files` only, plus the root signals.
 * An unreadable folder that is not one of those ancestors does not fail the effect.
 * A manifest counts only when `lstat` says it is a regular file.
 */
export function layoutForFiles(
  root: string,
  files: readonly string[],
  lists: IdentityLists,
): Effect.Effect<RepoLayout, never, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const found = yield* manifestPaths(fs, path, root, files, lists)
    const packageJson = yield* readRegular(fs, path.join(root, PACKAGE_JSON))
    const cargo = yield* readRegular(fs, path.join(root, CARGO_TOML))
    return layoutFromPaths(found, (name: string) => rootText(name, packageJson, cargo), lists)
  })
}

/**
 * Manifests in each ancestor directory, and root marker files.
 */
function manifestPaths(
  fs: FileSystem.FileSystem,
  path: Path.Path,
  root: string,
  files: readonly string[],
  lists: IdentityLists,
): Effect.Effect<readonly string[], never> {
  return Effect.gen(function* () {
    const found: string[] = []
    for (const dir of ancestorDirs(files)) yield* addDir(fs, path, root, dir, lists, found)
    return found
  })
}

/**
 * One directory: its manifest files, and the root markers when `dir` is the repo root.
 */
function addDir(
  fs: FileSystem.FileSystem,
  path: Path.Path,
  root: string,
  dir: string,
  lists: IdentityLists,
  found: string[],
): Effect.Effect<void, never> {
  return Effect.gen(function* () {
    for (const name of lists.manifests) {
      const rel = dir.length === 0 ? name : `${dir}/${name}`
      if (yield* isRegular(fs, path.join(root, rel))) found.push(rel)
    }
    if (dir !== "") return
    for (const name of lists.markers) {
      if (yield* isRegular(fs, path.join(root, name))) found.push(name)
    }
  })
}

/**
 * The repo root and every parent directory of a changed file.
 */
function ancestorDirs(files: readonly string[]): readonly string[] {
  const dirs = new Set<string>([""])
  for (const file of files) addAncestors(dirs, file)
  return [...dirs]
}

/**
 * Parent directories of one repo-relative file.
 */
function addAncestors(dirs: Set<string>, file: string): void {
  const rel = normalizeRepoPath(file)
  if (rel === null || rel === "") return
  let dir = ""
  for (const part of rel.split("/").slice(0, -1)) {
    dir = dir.length === 0 ? part : `${dir}/${part}`
    dirs.add(dir)
  }
}

/**
 * The two root files a layout is allowed to read. Any other name is unread.
 */
function rootText(name: string, packageJson: string | undefined, cargo: string | undefined): string | undefined {
  if (name === PACKAGE_JSON) return packageJson
  if (name === CARGO_TOML) return cargo
  return undefined
}

/**
 * File text when `lstat` says `file` is a regular file. A symlink is unread.
 */
function readRegular(fs: FileSystem.FileSystem, file: string): Effect.Effect<string | undefined, never> {
  return Effect.gen(function* () {
    if (!(yield* isRegular(fs, file))) return undefined
    return yield* fs.readFileString(file).pipe(Effect.catch(() => Effect.succeed(undefined)))
  })
}

/**
 * True when `file` is a regular file. A symlink is false, and a missing path is false.
 */
function isRegular(fs: FileSystem.FileSystem, file: string): Effect.Effect<boolean, never> {
  return fs.lstat(file).pipe(Effect.match({
    onFailure: () => false,
    onSuccess: (info) => info.type === "File",
  }))
}
