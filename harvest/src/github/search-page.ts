import { Effect, Schema } from "effect"
import { MAX_SEARCH_PAGES, SEARCH_PAGE_SIZE } from "../constants.ts"
import type { PrRef } from "../domain/pr-ref.ts"
import { GithubApiError } from "../errors/github-api-error.ts"
import { prRefFromRepositoryUrl } from "./search-ref.ts"
import { SearchResponseSchema } from "./search-schema.ts"

/** One decoded search page. */
export interface SearchPage {
  readonly totalCount: number
  readonly incomplete: boolean
  readonly refs: readonly PrRef[]
  readonly itemCount: number
}

/**
 * Decodes one search body into pull-request refs. Items with an odd repository URL are dropped.
 */
export function decodeSearchPage(input: unknown): Effect.Effect<SearchPage, GithubApiError> {
  return Schema.decodeUnknownEffect(SearchResponseSchema)(input).pipe(
    Effect.map((page) => {
      const refs: PrRef[] = []
      for (const item of page.items) {
        const ref = prRefFromRepositoryUrl(item.repository_url, item.number)
        if (ref !== null) refs.push(ref)
      }
      return {
        totalCount: page.total_count,
        incomplete: page.incomplete_results === true,
        refs,
        itemCount: page.items.length,
      }
    }),
    Effect.mapError((error) => new GithubApiError({ message: `search response: ${error.message}`, status: 0 })),
  )
}

/** Every ref from a query, plus whether the 1,000-hit cap stopped the walk. */
export interface SearchCollection {
  readonly refs: readonly PrRef[]
  readonly truncated: boolean
}

/**
 * Follows search pages until a short page, the reported total, or the 1,000-hit cap.
 */
export function collectSearchPages<E>(
  load: (page: number) => Effect.Effect<SearchPage, E>,
): Effect.Effect<SearchCollection, E> {
  return Effect.gen(function* () {
    const refs: PrRef[] = []
    let seen = 0
    let total = 0
    for (let page = 1; page <= MAX_SEARCH_PAGES; page += 1) {
      const result = yield* load(page)
      total = result.totalCount
      seen += result.itemCount
      for (const ref of result.refs) refs.push(ref)
      if (result.itemCount < SEARCH_PAGE_SIZE || seen >= total) return { refs, truncated: false }
    }
    return { refs, truncated: seen < total }
  })
}
