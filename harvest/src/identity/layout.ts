export { layoutOnDisk } from "./disk.ts"
export { layoutFromPaths } from "./layout-from-paths.ts"
export { scopeOf, scopeOfDir, scopeOfFile } from "./scope.ts"

/** Whether a checkout is a monorepo, and which directories directly hold a manifest. */
export interface RepoLayout {
  readonly monorepo: boolean
  readonly manifestDirs: ReadonlySet<string>
}
