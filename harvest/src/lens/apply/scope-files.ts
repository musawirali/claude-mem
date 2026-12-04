import { scopeOf, type RepoLayout } from "../../identity/index.ts"

/**
 * Scopes of the changed files. No map, a repo that is not a monorepo, or only
 * repo-level files yield an empty list.
 */
export const scopesForFiles = (files: readonly string[], layout: RepoLayout | null): readonly string[] => {
  if (layout === null || !layout.monorepo) return []
  return unionScopes(files.map((file) => scopeOf(layout, file)), [])
}

/** Sorted unique scopes from both sides. Repo level (`""`) is dropped. */
export const unionScopes = (left: readonly string[], right: readonly string[]): readonly string[] => {
  const found = new Set<string>()
  for (const scope of left) addScope(found, scope)
  for (const scope of right) addScope(found, scope)
  return [...found].sort()
}

/** Keeps a non-empty scope. */
const addScope = (found: Set<string>, scope: string): void => {
  if (scope !== "") found.add(scope)
}
