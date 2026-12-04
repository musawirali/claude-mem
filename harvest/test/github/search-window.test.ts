import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { searchWindow } from "../../src/github/search-window.ts"

describe("search window", () => {
  test("splits a window whose total is over 900 and does not keep the parent page", async () => {
    const queries: string[] = []
    const refs = await Effect.runPromise(searchWindow(
      "org:acme type:pr",
      Date.parse("2026-11-01T00:00:00Z"),
      Date.parse("2026-12-01T00:00:00Z"),
      false,
      (query) => {
        queries.push(query)
        const half = query.includes("..")
        return Effect.succeed({
          totalCount: half ? 1 : 1000,
          incomplete: false,
          itemCount: 1,
          refs: [{ owner: "acme", repo: "widget", number: half ? 2 : 1 }],
        })
      },
      () => Effect.void,
    ))
    expect(queries[0]).toBe("org:acme type:pr updated:>=2026-11-01T00:00:00Z")
    expect(queries.slice(1).every((query) => query.includes(".."))).toBe(true)
    expect(refs.every((ref) => ref.number === 2)).toBe(true)
    expect(refs.length).toBeGreaterThan(0)
  })

  test("splits a multi-year window until each slice can be searched", async () => {
    const end = "2026-12-03T00:00:00Z"
    const queries: string[] = []
    const refs = await Effect.runPromise(searchWindow(
      "type:pr",
      Date.parse("2018-01-01T00:00:00Z"),
      Date.parse(end),
      false,
      (query) => {
        queries.push(query)
        const wide = spanMs(query, end) > 366 * 24 * 60 * 60 * 1000
        return Effect.succeed({
          totalCount: wide ? 901 : 1,
          incomplete: false,
          itemCount: 1,
          refs: [{ owner: "acme", repo: "widget", number: wide ? 1 : 2 }],
        })
      },
      () => Effect.void,
    ))
    expect(queries.length).toBeGreaterThan(2)
    expect(refs.length).toBeGreaterThan(0)
    expect(refs.every((ref) => ref.number === 2)).toBe(true)
  })
})

/**
 * The width of a search qualifier. An open window ends at `end`.
 */
function spanMs(query: string, end: string): number {
  const closed = /updated:(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)\.\.(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)/.exec(query)
  const start = closed?.[1] ?? /updated:>=(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)/.exec(query)?.[1]
  const stop = closed?.[2] ?? end
  if (start === undefined) return 0
  return Date.parse(stop) - Date.parse(start)
}
