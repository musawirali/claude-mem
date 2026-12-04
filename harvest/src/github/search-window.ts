import { Effect } from "effect"
import { SEARCH_PAGE_SIZE, SEARCH_SPLIT_AT } from "../constants.ts"
import type { PrRef } from "../domain/pr-ref.ts"
import { formatHarvestedAt } from "../note/format-harvested-at.ts"
import type { SearchPage } from "./search-page.ts"

/** Loads one page of one search query. */
export type PageLoad<E> = (query: string, page: number) => Effect.Effect<SearchPage, E>

/**
 * A window shorter than one second cannot be split again.
 */
function canSplit(startMs: number, endMs: number): boolean {
  return endMs - startMs > 1000
}

/**
 * The search qualifier for a window. The top call is open-ended; a half is a closed range.
 */
function qualifier(startMs: number, endMs: number, closed: boolean): string {
  const start = formatHarvestedAt(startMs)
  if (!closed) return `updated:>=${start}`
  return `updated:${start}..${formatHarvestedAt(endMs)}`
}

/**
 * Pages after the first. The first page is already in hand so a split decision does not fetch it twice.
 */
function restPages<E>(query: string, first: SearchPage, load: PageLoad<E>): Effect.Effect<readonly PrRef[], E> {
  return Effect.gen(function* () {
    const refs: PrRef[] = [...first.refs]
    let seen = first.itemCount
    if (first.itemCount < SEARCH_PAGE_SIZE || seen >= first.totalCount) return refs
    for (let page = 2; page <= 10; page += 1) {
      const next = yield* load(query, page)
      for (const ref of next.refs) refs.push(ref)
      seen += next.itemCount
      if (next.itemCount < SEARCH_PAGE_SIZE || seen >= next.totalCount) return refs
    }
    return refs
  })
}

/**
 * Searches one time window. When GitHub reports more than 900 hits, each half is searched instead.
 */
export function searchWindow<E>(
  base: string,
  startMs: number,
  endMs: number,
  closed: boolean,
  load: PageLoad<E>,
  note: (message: string) => Effect.Effect<void, E>,
): Effect.Effect<readonly PrRef[], E> {
  const query = `${base} ${qualifier(startMs, endMs, closed)}`
  return Effect.gen(function* () {
    const first = yield* load(query, 1)
    if (first.totalCount > SEARCH_SPLIT_AT && !canSplit(startMs, endMs)) yield* note("ERROR search slice still above 900")
    if (first.totalCount > SEARCH_SPLIT_AT && canSplit(startMs, endMs)) {
      const mid = startMs + Math.floor((endMs - startMs) / 2)
      const left = yield* searchWindow(base, startMs, mid, true, load, note)
      const right = yield* searchWindow(base, mid, endMs, true, load, note)
      return [...left, ...right]
    }
    return yield* restPages(query, first, load)
  })
}
