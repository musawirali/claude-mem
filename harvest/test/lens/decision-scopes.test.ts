import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect } from "effect"
import { readScopeMap } from "../../src/code/scope-map.ts"
import { encodeLens } from "../../src/lens/apply/encode-lens.ts"
import { loadDecisionScopes, type ScopeMapReader } from "../../src/lens/apply/decision-scopes.ts"
import type { BatchInput } from "../../src/lens/model/batch-input.ts"
import { scopesForFiles } from "../../src/lens/apply/scope-files.ts"
import { mergeLens } from "../../src/lens/apply/merge.ts"
import { renderLens } from "../../src/lens/apply/render.ts"
import { decodeLensDocument } from "../../src/lens/decode-document.ts"
import type { ClassifierOutput } from "../../src/lens/model/classifier-output.ts"
import { emptyLens } from "../../src/lens/model/lens-document.ts"
import type { RepoLayout } from "../../src/identity/index.ts"
import { TODAY } from "./support/run.ts"

/** A monorepo whose outermost app folders are the scopes. */
const layout: RepoLayout = {
  monorepo: true,
  manifestDirs: new Set(["apps/web", "apps/web/cdk", "apps/api"]),
}

/** One classifier file. */
const output = (prs: ClassifierOutput["prs"]): ClassifierOutput => ({
  repo: "example-org/example-repo",
  prs,
  rewords: [],
  merges: [],
})

describe("decision scopes", () => {
  test("maps changed files through a fixed layout and drops repo level", () => {
    const scopes = scopesForFiles(
      ["apps/web/cdk/stack.ts", "README.md", "apps/api/src/lib.ts", "node_modules/left-pad/index.js"],
      layout,
    )
    expect(scopes).toEqual(["apps/api", "apps/web"])
    expect(scopesForFiles(["README.md", "docs/guide.md"], layout)).toEqual([])
    expect(scopesForFiles(["apps/web/src/a.ts"], null)).toEqual([])
    expect(scopesForFiles(["apps/web/src/a.ts"], { monorepo: false, manifestDirs: layout.manifestDirs })).toEqual([])
  })

  test("a replacement takes the union, and a repo-level pull request adds none", () => {
    const previous = {
      ...emptyLens("example-org/example-repo", TODAY),
      decisions: [{ id: "d-1", statement: "Old.", date: "2026-11-01", pr: 4, scopes: ["apps/api"] }],
      nextIds: { rule: 1, decision: 2, tuning: 1 },
    }
    const web = scopesForFiles(["apps/web/src/page.ts"], layout)
    const replaced = mergeLens(previous, output([{
      pr: 10,
      date: "2026-12-01",
      items: [{ type: "decision", statement: "Newer.", replaces: "d-1" }],
    }]), TODAY, { "10": "h" }, new Map([[10, web]]))
    expect(replaced.decisions.map((decision) => decision.scopes)).toEqual([["apps/api", "apps/web"]])
    const kept = mergeLens(previous, output([{
      pr: 11,
      date: "2026-12-02",
      items: [{ type: "decision", statement: "Still scoped.", replaces: "d-1" }],
    }]), TODAY, { "11": "h" }, new Map([[11, []]]))
    expect(kept.decisions[0]?.scopes).toEqual(["apps/api"])
    const repoLevel = mergeLens(emptyLens("example-org/example-repo", TODAY), output([{
      pr: 3,
      date: "2026-12-01",
      items: [{ type: "decision", statement: "Repo wide." }],
    }]), TODAY, { "3": "h" }, new Map([[3, scopesForFiles(["README.md"], layout)]]))
    expect(repoLevel.decisions[0]?.scopes).toEqual([])
    expect(encodeLens(repoLevel)).toContain('"scopes": []')
  })

  test("old lens JSON without scopes decodes as an empty list", async () => {
    const decoded = await Effect.runPromise(decodeLensDocument({
      version: 1,
      repo: "example-org/example-repo",
      updatedAt: TODAY,
      rules: [],
      decisions: [{ id: "d-1", statement: "Keep it.", date: "2026-11-01", pr: 7 }],
      tuning: [],
      processed: {},
      nextIds: { rule: 1, decision: 2, tuning: 1 },
    }))
    expect(decoded.decisions[0]?.scopes).toEqual([])
  })

  test("the lens page shows a scoped decision's scopes after the statement", () => {
    const page = renderLens({
      ...emptyLens("example-org/example-repo", TODAY),
      decisions: [
        { id: "d-1", statement: "Keep the lock order.", date: "2026-12-01", pr: 7, scopes: ["apps/web"] },
        { id: "d-2", statement: "Use Effect.", date: "2026-11-01", pr: 8, scopes: ["apps/api", "apps/web"] },
        { id: "d-3", statement: "Repo wide.", date: "2026-10-01", pr: 9, scopes: [] },
      ],
    }, undefined, TODAY)
    const lines = page.split("\n")
    expect(lines).toContain("- 2026-12-01: Keep the lock order. (apps/web) [[example-org--example-repo-pr-7]]")
    expect(lines).toContain("- 2026-11-01: Use Effect. (apps/api, apps/web) [[example-org--example-repo-pr-8]]")
    expect(lines).toContain("- 2026-10-01: Repo wide. [[example-org--example-repo-pr-9]]")
  })

  test("apply uses the injected scope map and does not need a built file", async () => {
    const state = mkdtempSync(join(tmpdir(), "decision-scopes-"))
    const readMap: ScopeMapReader = (dir, owner, repo) => {
      expect(dir).toBe(state)
      expect(owner).toBe("example-org")
      expect(repo).toBe("example-repo")
      return Effect.succeed(layout)
    }
    try {
      const file = join(state, "harvest", "example-org", "example-repo-10.json")
      mkdirSync(join(file, ".."), { recursive: true })
      writeFileSync(file, `${JSON.stringify(harvested(10, ["apps/web/src/page.ts"]))}\n`)
      const scopes = await Effect.runPromise(loadDecisionScopes(state, batch(10), readMap).pipe(
        Effect.provide(nodeServices),
      ))
      expect(scopes.get(10)).toEqual(["apps/web"])
    } finally {
      rmSync(state, { recursive: true, force: true })
    }
  })

  test("a scope map older than a day is still read", async () => {
    const state = mkdtempSync(join(tmpdir(), "decision-scopes-"))
    const file = join(state, "code", "example-org", "example-repo.scopes.json")
    mkdirSync(join(file, ".."), { recursive: true })
    writeFileSync(file, `${JSON.stringify({
      sha: "abc",
      branch: "main",
      builtAt: "2020-01-01T00:00:00.000Z",
      monorepo: true,
      manifestDirs: ["apps/web"],
    })}\n`)
    try {
      const found = await Effect.runPromise(readScopeMap(state, "example-org", "example-repo").pipe(
        Effect.provide(nodeServices),
      ))
      expect(found?.monorepo).toBe(true)
      expect([...(found?.manifestDirs ?? [])]).toEqual(["apps/web"])
    } finally {
      rmSync(state, { recursive: true, force: true })
    }
  })
})

/**
 * One batch whose only pull request is `pr`.
 */
function batch(pr: number): BatchInput {
  return {
    repo: "example-org/example-repo",
    lens: { rules: [], decisions: [], tuning: [] },
    prs: [{
      pr,
      title: "t",
      lastActivity: TODAY,
      verdicts: [],
      threads: [],
      myComments: [],
      briefs: [],
      posted: [],
    }],
  }
}

/**
 * A harvested pull request with the given changed paths.
 */
function harvested(number: number, files: readonly string[]): {
  readonly owner: string
  readonly repo: string
  readonly number: number
  readonly title: string
  readonly myLastActivity: string
  readonly reviews: readonly []
  readonly threads: readonly []
  readonly issueComments: readonly []
  readonly files: readonly { readonly path: string }[]
} {
  return {
    owner: "example-org",
    repo: "example-repo",
    number,
    title: "t",
    myLastActivity: TODAY,
    reviews: [],
    threads: [],
    issueComments: [],
    files: files.map((path) => ({ path })),
  }
}
