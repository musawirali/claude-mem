import { describe, expect, test } from "bun:test"
import { Effect, Scope } from "effect"
import { classifyResponse } from "../../src/github/classify-response.ts"
import { ghPostOnce } from "../../src/github/gh-post-once.ts"
import { userArgs } from "../../src/github/gh-args.ts"
import { runGhOnce } from "../../src/github/run-gh.ts"
import type { GhSpawner } from "../../src/github/spawn-gh.ts"
import { reviewArgs } from "../../src/post/endpoints.ts"
import { ghHandle, httpBytes } from "../helpers/gh-handle.ts"

const NOW = Date.parse("2026-12-03T00:00:00Z")
const PHRASES = ["gh auth login", "authentication required", "not logged in"] as const
const REF = { owner: "example-org", repo: "example-repo", number: 12 }

/**
 * A spawner that returns one HTTP body.
 */
function httpSpawner(status: number, body: string): GhSpawner {
  return {
    spawn: () => Effect.gen(function* () {
      yield* Scope.Scope
      return ghHandle(httpBytes(status, body), "", 0)
    }),
  }
}

/**
 * `"ok"` or the error tag.
 */
function tagOf(effect: Effect.Effect<unknown, { readonly _tag: string }>): Promise<string> {
  return Effect.runPromise(Effect.match(effect, {
    onFailure: (error) => error._tag,
    onSuccess: () => "ok",
  }))
}

/**
 * A 429 with a Retry-After header, in seconds.
 */
function limited(seconds: number) {
  return classifyResponse({
    status: 429,
    headers: new Map([["retry-after", String(seconds)]]),
    body: "secondary rate limit",
  }, "", NOW)
}

describe("classifyResponse", () => {
  test("a Retry-After over 120 seconds fails the call, and a shorter one is retried", () => {
    expect(limited(121)._tag).toBe("Fail")
    expect(limited(120)._tag).toBe("Retry")
  })

  test("a 200 POST and a 200 GET whose bodies quote auth phrases are successes", async () => {
    for (const phrase of PHRASES) {
      const postBody = `{"id":9,"html_url":"https://github.com/example-org/example-repo/pull/12#pullrequestreview-9","note":"${phrase}"}`
      const getBody = `{"login":"ada","bio":"${phrase}"}`
      const posted = classifyResponse({ status: 200, headers: new Map(), body: postBody }, "", NOW)
      const got = classifyResponse({ status: 200, headers: new Map(), body: getBody }, "", NOW)
      expect(posted._tag).toBe("Ok")
      expect(got._tag).toBe("Ok")
      const post = await tagOf(ghPostOnce(httpSpawner(200, postBody), { log: () => Effect.void }, "post", reviewArgs(REF), new Uint8Array([123, 125])))
      const get = await tagOf(runGhOnce(httpSpawner(200, getBody), userArgs()))
      expect(post).toBe("ok")
      expect(get).toBe("ok")
    }
  })

  test("a non-2xx response and a gh failure still count as logged out", () => {
    expect(classifyResponse({ status: 401, headers: new Map(), body: "nope" }, "", NOW)._tag).toBe("Auth")
    expect(classifyResponse({ status: 0, headers: new Map(), body: "" }, "not logged in", NOW)._tag).toBe("Auth")
  })
})
