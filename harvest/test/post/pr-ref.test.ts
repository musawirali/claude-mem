import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "bun:test"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect, FileSystem, Path } from "effect"
import { parsePrRef } from "../../src/cli/parse-pr-ref.ts"
import { reviewArgs } from "../../src/post/endpoints.ts"
import { readBrief } from "../../src/post/read-brief.ts"
import { briefRelativePath } from "../../src/vault/note-path.ts"

/**
 * `"ok"` plus the text, or the error tag.
 */
function outcome(effect: Effect.Effect<string, { readonly _tag: string }>): Promise<string> {
  return Effect.runPromise(Effect.match(effect, {
    onFailure: (error) => error._tag,
    onSuccess: (text) => text,
  }))
}

describe("pull request names", () => {
  test("owner and repo cannot be . or .. on the API path or the brief path", async () => {
    expect(parsePrRef("org/..#1")).toBeNull()
    expect(parsePrRef("org/.#1")).toBeNull()
    expect(parsePrRef("../repo#1")).toBeNull()
    expect(parsePrRef("./repo#1")).toBeNull()
    expect(parsePrRef("https://github.com/org/../pull/1")).toBeNull()
    expect(parsePrRef("https://github.com/../repo/pull/1")).toBeNull()
    expect(parsePrRef("https://github.com/org/./pull/1")).toBeNull()
    const pr = parsePrRef("example-org/example-repo#12")
    expect(pr).toEqual({ owner: "example-org", repo: "example-repo", number: 12 })
    if (pr === null) return
    expect(reviewArgs(pr).at(-1)).toBe("repos/example-org/example-repo/pulls/12/reviews")
    expect(briefRelativePath(pr.owner, pr.repo, pr.number)).toBe("20-Projects/example-org/example-repo/reviews/example-org--example-repo-pr-12-brief.md")
    expect(parsePrRef("example.org/my.repo#1")).toEqual({ owner: "example.org", repo: "my.repo", number: 1 })
    const host = { GH_HOST: "github.example.com" }
    expect(parsePrRef("https://github.example.com/example-org/example-repo/pull/4", host)?.number).toBe(4)
    expect(parsePrRef("https://GitHub.Example.com/example-org/example-repo/pull/4", host)?.number).toBe(4)
    expect(parsePrRef("https://github.com/example-org/example-repo/pull/4", host)).toBeNull()
    expect(parsePrRef("https://github.com/example-org/example-repo/pull/4", {})?.number).toBe(4)
    expect(parsePrRef("https://github.com/example-org/example-repo/pull/4", { GH_HOST: "not a host" })).toBeNull()
    expect(parsePrRef("https://github.com/example-org/example-repo/pull/123abc")).toBeNull()
    expect(parsePrRef("https://github.com/example-org/example-repo/pull/123")?.number).toBe(123)
    const pull = "https://github.com/example-org/example-repo/pull/42"
    expect(parsePrRef(`${pull}/files`)?.number).toBe(42)
    expect(parsePrRef(`${pull}/commits`)?.number).toBe(42)
    expect(parsePrRef(`${pull}/`)?.number).toBe(42)
    expect(parsePrRef(`${pull}?w=1`)?.number).toBe(42)
    expect(parsePrRef(`${pull}#discussion_r1`)?.number).toBe(42)
    const vault = mkdtempSync(join(tmpdir(), "vault-dot-"))
    const leaked = join(vault, "reviews")
    mkdirSync(leaked)
    writeFileSync(join(leaked, "..-pr-1-brief.md"), "LEAKED")
    const read = Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      return yield* readBrief(fs, path, vault, { owner: "org", repo: "..", number: 1 }, { log: () => Effect.void })
    }).pipe(Effect.provide(nodeServices))
    expect(await outcome(read)).toBe("BadArgumentsError")
  })
})
