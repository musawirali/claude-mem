import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import { describe, expect, test } from "bun:test"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect } from "effect"
import { RepoQuery, RepoQueryLive } from "../../src/code/repo-query.ts"

describe("repo query", () => {
  test("a 404 is a missing root file even when gh exits non-zero, and the ref is encoded", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-gh-"))
    const bin = join(root, "bin")
    const log = join(root, "args")
    mkdirSync(bin)
    writeFileSync(join(bin, "gh"), `#!/bin/sh
printf '%s\n' "$@" > ${JSON.stringify(log)}
printf 'HTTP/2 404 \r\n\r\n'
exit 1
`)
    chmodSync(join(bin, "gh"), 0o755)
    const previous = process.env["PATH"]
    process.env["PATH"] = `${bin}${delimiter}${previous ?? ""}`
    const read = Effect.gen(function* () {
      const query = yield* RepoQuery
      return yield* query.rootFile("example-org", "example-repo", "feature/a b", "package.json")
    }).pipe(Effect.provide(RepoQueryLive), Effect.provide(nodeServices), Effect.match({
      onFailure: (error) => error.message,
      onSuccess: (text) => text,
    }))
    try {
      expect(await Effect.runPromise(read)).toBeUndefined()
      expect(readFileSync(log, "utf8")).toContain("?ref=feature%2Fa%20b")
    } finally {
      if (previous === undefined) delete process.env["PATH"]
      else process.env["PATH"] = previous
      rmSync(root, { recursive: true, force: true })
    }
  })
})
