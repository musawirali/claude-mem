import { Effect, FileSystem } from "effect"
import { IdentityListsService } from "../identity/lists.ts"
import { codeFailure, type CodeError } from "./code-error.ts"
import { RepoQuery } from "./repo-query.ts"
import { hasRootMarker, layoutOf, ROOT_FILES, unread, type ScopeBuilt } from "./scope-map-layout.ts"
import type { TreeListing } from "./tree-body.ts"

/**
 * One trees response, plus the root files when no marker is in the path list.
 */
export function fromApi(
  owner: string,
  repo: string,
  branch: string,
  query: RepoQuery["Service"],
): Effect.Effect<ScopeBuilt, CodeError, FileSystem.FileSystem | IdentityListsService> {
  return Effect.gen(function* () {
    const listing = yield* query.tree(owner, repo, branch)
    if (listing.truncated) return yield* codeFailure("git tree is truncated")
    const read = yield* rootFromApi(owner, repo, branch, listing, query)
    return { sha: listing.sha, layout: yield* layoutOf(listing.paths, read) }
  })
}

/**
 * The contents API for the same two root files.
 */
function rootFromApi(
  owner: string,
  repo: string,
  branch: string,
  listing: TreeListing,
  query: RepoQuery["Service"],
): Effect.Effect<(name: string) => string | undefined, CodeError, FileSystem.FileSystem | IdentityListsService> {
  return Effect.gen(function* () {
    const lists = yield* IdentityListsService
    if (hasRootMarker(listing.paths, lists)) return unread
    const texts = new Map<string, string>()
    for (const file of ROOT_FILES) {
      if (!listing.paths.includes(file)) continue
      const text = yield* query.rootFile(owner, repo, branch, file)
      if (text !== undefined) texts.set(file, text)
    }
    return (name: string) => texts.get(name)
  })
}
