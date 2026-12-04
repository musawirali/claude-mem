import { describe, expect, test } from "bun:test"
import { Effect, Ref, Scope } from "effect"
import { compareDiffArgs, compareJsonArgs, diffArgs, pullRequestArgs, searchArgs, userArgs } from "../../src/github/gh-args.ts"
import { pullArgs, pullFileArgs } from "../../src/post/endpoints.ts"
import { ghCall } from "../../src/github/gh-call.ts"
import {
  GRAPHQL_MUTATION_REFUSED,
  GRAPHQL_QUERY_MISSING,
  REST_BODY_REFUSED,
  REST_METHOD_REFUSED,
  readOnlyRefusal,
} from "../../src/github/read-only-guard.ts"
import type { GraphqlQuery } from "../../src/github/load-pull-request.ts"
import type { GhSpawner } from "../../src/github/run-gh.ts"
import { reviewArgs } from "../../src/post/endpoints.ts"
import { commandWords, ghHandle, httpBytes } from "../helpers/gh-handle.ts"

const REF = { owner: "example-org", repo: "example-repo", number: 12 }

const CONTENTS = [
  "api", "--include", "-X", "GET",
  "repos/example-org/example-repo/contents/src/a.ts?ref=abc1234",
  "-H", "Accept: application/vnd.github.raw",
]

const QUERIES: readonly GraphqlQuery[] = [
  { kind: "initial", cursor: null, threadId: null },
  { kind: "files", cursor: "f", threadId: null },
  { kind: "reviews", cursor: null, threadId: null },
  { kind: "threads", cursor: "t", threadId: null },
  { kind: "issue-comments", cursor: null, threadId: null },
  { kind: "thread-comments", cursor: "c", threadId: "thread-1" },
]

/**
 * A spawner that counts calls and returns a logged-in user.
 */
function countingSpawner(spawned: { count: number }): GhSpawner {
  return {
    spawn: (command) => Effect.gen(function* () {
      yield* Scope.Scope
      spawned.count += 1
      commandWords(command)
      return ghHandle(httpBytes(200, "{\"login\":\"ada\"}"), "", 0)
    }),
  }
}

/**
 * Runs `ghCall` and returns the error message, or "ok" plus the body.
 */
async function call(args: readonly string[], spawned: { count: number }): Promise<{ readonly tag: string; readonly message: string }> {
  const calls = await Effect.runPromise(Ref.make(0))
  const logger = { log: () => Effect.void }
  return Effect.runPromise(Effect.match(ghCall(countingSpawner(spawned), logger, calls, "probe", args), {
    onFailure: (error) => ({ tag: error._tag, message: error.message }),
    onSuccess: (body) => ({ tag: "ok", message: body }),
  }))
}

describe("read-only guard", () => {
  test("rejects -f, --field, -F, --raw-field and --input on REST, including with -X GET", () => {
    const rest = ["api", "-X", "GET", "repos/example-org/example-repo/pulls/1"]
    expect(readOnlyRefusal([...rest, "-f", "body=hello"])).toBe(REST_BODY_REFUSED)
    expect(readOnlyRefusal([...rest, "--field", "body=hello"])).toBe(REST_BODY_REFUSED)
    expect(readOnlyRefusal([...rest, "-F", "body=hello"])).toBe(REST_BODY_REFUSED)
    expect(readOnlyRefusal([...rest, "--raw-field", "body=hello"])).toBe(REST_BODY_REFUSED)
    expect(readOnlyRefusal(["api", "--input", "-", "repos/example-org/example-repo/pulls/1/reviews"])).toBe(REST_BODY_REFUSED)
    expect(readOnlyRefusal(["api", "--input=-", "repos/example-org/example-repo/pulls/1"])).toBe(REST_BODY_REFUSED)
    expect(readOnlyRefusal(["api", "-X", "POST", "repos/example-org/example-repo/pulls/1/reviews"])).toBe(REST_METHOD_REFUSED)
    expect(readOnlyRefusal(reviewArgs(REF))).toBe(REST_METHOD_REFUSED)
  })

  test("rejects a graphql mutation and a graphql call with no query", () => {
    expect(readOnlyRefusal(["api", "graphql", "-f", "query=\n  mutation { addReaction { clientMutationId } }"])).toBe(GRAPHQL_MUTATION_REFUSED)
    expect(readOnlyRefusal(["api", "graphql", "-f", "query=  Mutation { x }"])).toBe(GRAPHQL_MUTATION_REFUSED)
    expect(readOnlyRefusal(["api", "graphql"])).toBe(GRAPHQL_QUERY_MISSING)
  })

  test("existing reads still pass, including graphql queries and search without -f", () => {
    for (const query of QUERIES) expect(readOnlyRefusal(pullRequestArgs(REF, query))).toBeNull()
    expect(readOnlyRefusal(["api", "graphql", "-f", "query= \n query { viewer { login } }"])).toBeNull()
    expect(readOnlyRefusal(userArgs())).toBeNull()
    expect(readOnlyRefusal(searchArgs("type:pr reviewed-by:ada -author:ada", 1))).toBeNull()
    expect(searchArgs("a b", 2).includes("-f")).toBe(false)
    expect(searchArgs("a b", 2).includes("-F")).toBe(false)
    expect(readOnlyRefusal(diffArgs(REF.owner, REF.repo, REF.number))).toBeNull()
    expect(readOnlyRefusal(compareDiffArgs(REF.owner, REF.repo, "main", "abc1234"))).toBeNull()
    expect(readOnlyRefusal(compareJsonArgs(REF.owner, REF.repo, "main", "abc1234"))).toBeNull()
    expect(readOnlyRefusal(CONTENTS)).toBeNull()
    expect(readOnlyRefusal(pullArgs(REF))).toBeNull()
    expect(readOnlyRefusal(pullFileArgs(REF, 2))).toBeNull()
  })

  test("refuses anything outside the read allowlist", () => {
    expect(readOnlyRefusal(["pr", "merge", "12"])).not.toBeNull()
    expect(readOnlyRefusal(["api", "-iXPOST", "repos/o/r/pulls/1/reviews"])).not.toBeNull()
    expect(readOnlyRefusal(["api", "-p", "graphql", "repos/o/r/pulls/1/reviews", "-f", "query=query { x }", "-X", "POST"])).not.toBeNull()
    expect(readOnlyRefusal(["api", "graphql", "-f", "query=# c\nmutation { x }"])).not.toBeNull()
    expect(readOnlyRefusal(["api", "graphql", "-f", "query=query Q { x } mutation M { y }"])).not.toBeNull()
    expect(readOnlyRefusal(["api", "graphql", "-f", "query=query { x } subscription { y }"])).not.toBeNull()
    expect(readOnlyRefusal(["api", "graphql", "-F", "query=@m.gql"])).not.toBeNull()
    expect(readOnlyRefusal(["api", "graphql", "-f", "query=query { x }", "--input", "m.json"])).not.toBeNull()
    expect(readOnlyRefusal(["api", "graphql", "-f", "query=query { x(y: \"mutation\") { id } }"])).toBe(GRAPHQL_MUTATION_REFUSED)
    expect(readOnlyRefusal(["api", "graphql", "-f", "query=# comment\rmutation { addComment { clientMutationId } }"])).toBe(GRAPHQL_MUTATION_REFUSED)
    expect(readOnlyRefusal(["api", "graphql", "-f", 'query=query Q { a(x: """\\"""" """) } mutation M { addComment { clientMutationId } }'])).toBe(GRAPHQL_MUTATION_REFUSED)
    expect(readOnlyRefusal(["api", "graphql", "-f", "query=query { x } Subscription S { y }"])).toBe(GRAPHQL_MUTATION_REFUSED)
    expect(readOnlyRefusal(["api", "--paginate", "user"])).toBeNull()
  })

  test("every read arg builder passes the guard, and the review POST does not", () => {
    const reads = [
      searchArgs("org:example-org type:pr", 1),
      userArgs(),
      diffArgs(REF.owner, REF.repo, REF.number),
      compareDiffArgs(REF.owner, REF.repo, "main", "abc1234"),
      compareJsonArgs(REF.owner, REF.repo, "main", "abc1234"),
      CONTENTS,
      pullArgs(REF),
      pullFileArgs(REF, 1),
      ...QUERIES.map((query) => pullRequestArgs(REF, query)),
    ]
    for (const args of reads) expect(readOnlyRefusal(args)).toBeNull()
    expect(readOnlyRefusal(reviewArgs(REF))).not.toBeNull()
  })

  test("percent-encodes a search query so spaces, colons, comparisons and quotes round-trip", () => {
    const query = "org:example-org type:pr created:>=2026-01-01 \"fix: the widget\""
    const endpoint = "search/issues?q=org%3Aexample-org%20type%3Apr%20created%3A%3E%3D2026-01-01%20%22fix%3A%20the%20widget%22&per_page=100&page=3"
    const args = searchArgs(query, 3)
    expect(args).toEqual(["api", "--include", "-X", "GET", endpoint])
    const encoded = endpoint.slice("search/issues?q=".length, endpoint.indexOf("&per_page="))
    expect(decodeURIComponent(encoded)).toBe(query)
    expect(readOnlyRefusal(args)).toBeNull()
  })

  test("ghCall does not spawn for a REST body or a mutation, and still runs a query", async () => {
    const spawned = { count: 0 }
    const field = await call(["api", "repos/example-org/example-repo/pulls/1", "-f", "body=hello"], spawned)
    expect(field).toEqual({ tag: "GithubApiError", message: REST_BODY_REFUSED })
    const input = await call(["api", "--input", "-", "repos/example-org/example-repo/pulls/1/reviews"], spawned)
    expect(input.message).toBe(REST_BODY_REFUSED)
    const mutation = await call(["api", "graphql", "-f", "query=mutation { x }"], spawned)
    expect(mutation.message).toBe(GRAPHQL_MUTATION_REFUSED)
    expect(spawned.count).toBe(0)
    const user = await call(userArgs(), spawned)
    expect(user).toEqual({ tag: "ok", message: "{\"login\":\"ada\"}" })
    expect(spawned.count).toBe(1)
  })
})
