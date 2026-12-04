import { readFileSync } from "node:fs"
import { describe, expect, test } from "bun:test"
import { Effect, Scope } from "effect"
import { ghPostOnce } from "../../src/github/gh-post-once.ts"
import { runGhOnce, type GhSpawner } from "../../src/github/run-gh.ts"
import { reviewArgs } from "../../src/post/endpoints.ts"
import { ghHandle, httpBytes } from "../helpers/gh-handle.ts"

const REF = { owner: "example-org", repo: "example-repo", number: 1 }

/**
 * Counts spawn calls, then returns one HTTP body.
 */
function counting(status: number, body: string, stderr = ""): { readonly calls: { count: number }; readonly spawner: GhSpawner } {
  const calls = { count: 0 }
  const spawner: GhSpawner = {
    spawn: () => Effect.gen(function* () {
      calls.count += 1
      yield* Scope.Scope
      return ghHandle(httpBytes(status, body), stderr, 0)
    }),
  }
  return { calls, spawner }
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

describe("guarded read spawn", () => {
  test("a read does not spawn a POST", async () => {
    const fake = counting(201, "{}")
    const outcome = await tagOf(runGhOnce(fake.spawner, ["api", "-X", "POST", "repos/o/r/pulls/1/reviews"]))
    expect(fake.calls.count).toBe(0)
    expect(outcome).toBe("GithubApiError")
  })

  test("a read goes through the guarded spawn, and a 200 is ok before an auth sniff", async () => {
    const source = readFileSync(new URL("../../src/github/run-gh.ts", import.meta.url), "utf8")
    expect(source.includes("spawnGhRead(")).toBe(true)
    const raw = new TextEncoder().encode("HTTP/2.0 200 OK\r\nContent-Type: text/plain\r\n\r\nhello not logged in")
    const calls = { count: 0 }
    const spawner: GhSpawner = {
      spawn: () => Effect.gen(function* () {
        calls.count += 1
        yield* Scope.Scope
        return ghHandle(raw, "not logged in", 0)
      }),
    }
    const args = ["api", "--include", "-X", "GET", "repos/example-org/example-repo/contents/src/a.ts?ref=abc1234", "-H", "Accept: application/vnd.github.raw"]
    const body = await Effect.runPromise(runGhOnce(spawner, args))
    expect(calls.count).toBe(1)
    expect(body.body).toContain("not logged in")
  })

  test("the review POST must match reviewArgs, and a dot-dot repo never spawns", async () => {
    const logger = { log: () => Effect.void }
    const bytes = new Uint8Array([123, 125])
    const doubled = counting(201, "{}")
    const extra = await tagOf(ghPostOnce(doubled.spawner, logger, "post", ["api", "-X", "POST", "-X", "DELETE", "--input", "-", "repos/o/r/pulls/1/reviews"], bytes))
    expect(doubled.calls.count).toBe(0)
    expect(extra).toBe("GithubApiError")
    const smuggled = counting(201, "{}")
    const hidden = await tagOf(ghPostOnce(smuggled.spawner, logger, "post", ["api", "--include", "-X", "POST", "--input", "-", "-H", "repos/o/r/pulls/1/reviews"], bytes))
    expect(smuggled.calls.count).toBe(0)
    expect(hidden).toBe("GithubApiError")
    const walked = reviewArgs({ owner: "org", repo: "..", number: 1 })
    expect(walked.at(-1)).toBe("repos/org/../pulls/1/reviews")
    const escape = counting(201, "{}")
    const refused = await tagOf(ghPostOnce(escape.spawner, logger, "post", walked, bytes))
    expect(escape.calls.count).toBe(0)
    expect(refused).toBe("GithubApiError")
    const owner = reviewArgs({ owner: "..", repo: "repo", number: 1 })
    expect(owner.at(-1)).toBe("repos/../repo/pulls/1/reviews")
    const parent = counting(201, "{}")
    expect((await tagOf(ghPostOnce(parent.spawner, logger, "post", owner, bytes)))).toBe("GithubApiError")
    expect(parent.calls.count).toBe(0)
    const real = counting(201, "{\"id\":9,\"html_url\":\"https://github.com/example-org/example-repo/pull/1#pullrequestreview-9\"}")
    const posted = await tagOf(ghPostOnce(real.spawner, logger, "post", reviewArgs(REF), bytes))
    expect(real.calls.count).toBe(1)
    expect(posted).toBe("ok")
  })
})
