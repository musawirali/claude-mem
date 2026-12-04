import { Effect } from "effect"
import { IdentityListsService, type IdentityLists } from "../identity/lists.ts"
import { layoutFromPaths, type RepoLayout } from "../identity/layout.ts"
import type { CodeError } from "./code-error.ts"

/** Root files whose text can decide a monorepo when no marker file is present. */
export const ROOT_FILES = ["package.json", "Cargo.toml"]

/** A scope map built from one tree. */
export interface ScopeBuilt {
  readonly sha: string
  readonly layout: RepoLayout
}

/**
 * The layout of path names. `read` supplies root manifest text when the path list has no marker.
 */
export function layoutOf(
  paths: readonly string[],
  read: (name: string) => string | undefined,
): Effect.Effect<RepoLayout, CodeError, IdentityListsService> {
  return Effect.gen(function* () {
    const lists = yield* IdentityListsService
    return layoutFromPaths(paths, read, lists)
  })
}

/**
 * True when a workspace marker sits at the repo root.
 */
export function hasRootMarker(paths: readonly string[], lists: IdentityLists): boolean {
  return paths.some((file) => !file.includes("/") && lists.markers.has(file))
}

/**
 * No file body.
 */
export function unread(_name: string): undefined {
  return undefined
}
