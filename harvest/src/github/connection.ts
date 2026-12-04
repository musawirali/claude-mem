import { Effect } from "effect"
import { MAX_GRAPHQL_PAGES } from "../constants.ts"
import { GithubApiError } from "../errors/github-api-error.ts"

/** One page of a GraphQL connection. */
export interface Connection<T> {
  readonly nodes: readonly T[]
  readonly hasNextPage: boolean
  readonly endCursor: string | null
}

/**
 * Drops null nodes and copies page info.
 */
export function toConnection<T, N>(
  pageInfo: { readonly hasNextPage: boolean; readonly endCursor: string | null },
  nodes: ReadonlyArray<N | null> | null,
  map: (node: N) => T,
): Connection<T> {
  const mapped: T[] = []
  for (const node of nodes ?? []) {
    if (node !== null) mapped.push(map(node))
  }
  return { nodes: mapped, hasNextPage: pageInfo.hasNextPage, endCursor: pageInfo.endCursor }
}

/**
 * Appends every page after the first. A cursor that does not advance fails the sync.
 */
export function collectRest<T, E>(
  first: Connection<T>,
  load: (cursor: string) => Effect.Effect<Connection<T>, E>,
): Effect.Effect<readonly T[], E | GithubApiError> {
  return Effect.gen(function* () {
    const nodes: T[] = [...first.nodes]
    let hasNext = first.hasNextPage
    let cursor = first.endCursor
    let pages = 0
    while (hasNext) {
      if (cursor === null || pages >= MAX_GRAPHQL_PAGES) {
        return yield* new GithubApiError({ message: "GitHub connection page did not advance", status: 0 })
      }
      const page = yield* load(cursor)
      for (const node of page.nodes) nodes.push(node)
      hasNext = page.hasNextPage
      cursor = page.endCursor
      pages += 1
    }
    return nodes
  })
}
