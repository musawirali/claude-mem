import { classifyPath } from "./classify-path.ts"
import type { RepoLayout } from "./layout.ts"
import type { IdentityLists } from "./lists.ts"
import { listsReady } from "./lists.ts"
import { workspaceRoot } from "./root-signals.ts"

/**
 * Layout from a repo-relative file list, such as `git ls-tree`.
 * `readRootFile` is consulted only for `package.json` and `Cargo.toml`.
 * Empty identity lists stay at repo level, even when those files would say otherwise.
 */
export function layoutFromPaths(
  paths: readonly string[],
  readRootFile: (name: string) => string | undefined,
  lists: IdentityLists,
): RepoLayout {
  const manifestDirs = new Set<string>()
  if (!listsReady(lists)) return { monorepo: false, manifestDirs }
  let marker = false
  for (const raw of paths) {
    const found = classifyPath(raw, lists)
    if (found.marker) marker = true
    if (found.manifestDir !== null) manifestDirs.add(found.manifestDir)
  }
  return { monorepo: marker || workspaceRoot(readRootFile), manifestDirs }
}
