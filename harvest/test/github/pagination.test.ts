import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import type { GraphqlFetch, GraphqlQuery } from "../../src/github/load-pull-request.ts"
import { loadPullRequest } from "../../src/github/load-pull-request.ts"
import { readEnvelope } from "../../src/github/read-envelope.ts"
import { collectSearchPages, type SearchPage } from "../../src/github/search-page.ts"

const REF = { owner: "acme", repo: "widget", number: 12 }

/**
 * One search page of synthetic refs.
 */
function searchPage(count: number, start: number, total: number): SearchPage {
  const refs = Array.from({ length: count }, (_, index) => ({ owner: "acme", repo: "widget", number: start + index }))
  return { totalCount: total, incomplete: false, refs, itemCount: count }
}

const empty = { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] }

describe("pagination", () => {
  test("accepts a GraphQL body that omits errors", async () => {
    const data = await Effect.runPromise(readEnvelope({ data: { repository: null } }))
    expect(data).toEqual({ repository: null })
  })

  test("follows a second search page", async () => {
    const pages: number[] = []
    const collected = await Effect.runPromise(collectSearchPages((page) => {
      pages.push(page)
      return Effect.succeed(page === 1 ? searchPage(100, 1, 102) : searchPage(2, 101, 102))
    }))
    expect(pages).toEqual([1, 2])
    expect(collected.refs.length).toBe(102)
    expect(collected.truncated).toBe(false)
  })

  test("follows file and thread-comment pages", async () => {
    const kinds: string[] = []
    const fetch: GraphqlFetch = (query: GraphqlQuery) => {
      kinds.push(query.kind)
      return Effect.succeed(payload(query))
    }
    const pr = await Effect.runPromise(loadPullRequest(REF, fetch))
    expect(kinds).toEqual(["initial", "files", "thread-comments"])
    expect(pr.files.map((file) => file.path)).toEqual(["README.md", "src/a.ts", "src/b.ts"])
    expect(pr.threads[0]?.comments.map((comment) => comment.id)).toEqual(["c1", "c2"])
    expect(pr.baseRefName).toBe("main")
  })
})

/**
 * A synthetic GraphQL `data` object for one page kind.
 */
function payload(query: GraphqlQuery): unknown {
  if (query.kind === "initial") return initial()
  if (query.kind === "files") return filesPage()
  return threadCommentsPage()
}

/**
 * The first page. Files and one thread's comments continue.
 */
function initial(): unknown {
  return {
    repository: {
      pullRequest: {
        title: "Fix the widget",
        url: "https://github.com/acme/widget/pull/12",
        state: "OPEN",
        merged: false,
        mergedAt: null,
        additions: 3,
        deletions: 1,
        changedFiles: 3,
        baseRefName: "main",
        author: { login: "grace", __typename: "User" },
        files: { pageInfo: { hasNextPage: true, endCursor: "f2" }, nodes: [{ path: "README.md", additions: 1, deletions: 0 }] },
        reviews: empty,
        reviewThreads: {
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [{
            id: "t1",
            isResolved: true,
            isOutdated: false,
            path: "src/a.ts",
            line: 4,
            originalLine: 4,
            comments: {
              pageInfo: { hasNextPage: true, endCursor: "c2" },
              nodes: [{
                id: "c1",
                author: { login: "ada", __typename: "User" },
                body: "First",
                createdAt: "2026-12-01T00:00:00Z",
                diffHunk: "@@ -1 +1 @@",
                url: "https://github.com/acme/widget/pull/12#discussion_r1",
              }],
            },
          }],
        },
        comments: empty,
      },
    },
  }
}

/**
 * The second file page.
 */
function filesPage(): unknown {
  return {
    repository: {
      pullRequest: {
        files: {
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [
            { path: "src/a.ts", additions: 1, deletions: 1 },
            { path: "src/b.ts", additions: 1, deletions: 0 },
          ],
        },
      },
    },
  }
}

/**
 * The second comment page of the thread.
 */
function threadCommentsPage(): unknown {
  return {
    node: {
      comments: {
        pageInfo: { hasNextPage: false, endCursor: null },
        nodes: [{
          id: "c2",
          author: { login: "grace", __typename: "User" },
          body: "Done",
          createdAt: "2026-12-01T01:00:00Z",
          diffHunk: null,
          url: "https://github.com/acme/widget/pull/12#discussion_r2",
        }],
      },
    },
  }
}
