import { FileSystem, Path } from "effect"
import type { PlatformError } from "effect/PlatformError"
import { Effect } from "effect"
import { IGNORED_DIRS } from "./ignored.ts"

/**
 * Repo-relative files under a checkout. Ignored folders are not entered, and file contents are not read.
 */
export function listRepoFiles(
  fs: FileSystem.FileSystem,
  path: Path.Path,
  root: string,
): Effect.Effect<readonly string[], PlatformError> {
  return Effect.gen(function* () {
    const files: string[] = []
    const pending: string[] = [""]
    while (pending.length > 0) {
      const dir = pending.pop()
      if (dir === undefined) break
      const entries = yield* fs.readDirectoryEntries(absDir(path, root, dir))
      for (const entry of entries) consider(files, pending, dir, entry)
    }
    return files
  })
}

/**
 * Absolute directory for a repo-relative folder. The empty folder is the root.
 */
function absDir(path: Path.Path, root: string, dir: string): string {
  return dir === "" ? root : path.join(root, dir)
}

/**
 * Records a file, or queues a directory. Ignored names are dropped before either happens.
 */
function consider(
  files: string[],
  pending: string[],
  dir: string,
  entry: FileSystem.DirectoryEntry,
): void {
  if (IGNORED_DIRS.has(entry.name)) return
  const rel = dir === "" ? entry.name : `${dir}/${entry.name}`
  if (entry.type === "Directory") pending.push(rel)
  else if (entry.type === "File") files.push(rel)
}
