import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "bun:test"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect, Layer } from "effect"
import { codeLayout } from "../../src/code/code-layout.ts"
import { RepoQuery } from "../../src/code/repo-query.ts"
import { readScopeMap, refreshScopeMap, refreshScopeMapAt } from "../../src/code/scope-map.ts"
import type { GitRun } from "../../src/code/spawn-git.ts"
import type { TreeListing } from "../../src/code/tree-body.ts"
import { LOG_FILE_NAME } from "../../src/constants.ts"
import { VaultLogger } from "../../src/log/vault-logger.ts"
import { fixedLists } from "../helpers/code-layers.ts"

const SHA = "0123456789abcdef0123456789abcdef01234567"

/**
 * A query that records how often the tree endpoint is used.
 */
function query(listing: TreeListing, calls: { tree: number }) {
  return Layer.succeed(RepoQuery, {
    branch: () => Effect.succeed("main"),
    tree: () => Effect.sync(() => {
      calls.tree += 1
      return listing
    }),
    rootFile: () => Effect.succeed(undefined),
  })
}

/**
 * Git that answers fetch, rev-parse, and ls-tree and counts calls.
 */
function gitOf(listing: string, calls: { git: number }): GitRun {
  return {
    run: (args) => Effect.sync(() => {
      calls.git += 1
      const text = args.join(" ")
      if (text.includes("rev-parse")) return { stdout: `${SHA}\n`, stderr: "", exitCode: 0 }
      if (text.includes("ls-tree")) return { stdout: listing, stderr: "", exitCode: 0 }
      return { stdout: "", stderr: "", exitCode: 0 }
    }),
  }
}

describe("scope map", () => {
  test("a fresh file is the layout, and git is not required to read it", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-map-"))
    const state = join(root, "state")
    const layout = codeLayout(state, "example-org", "example-repo")
    if (layout === null) throw new Error("layout")
    mkdirSync(layout.ownerDir, { recursive: true })
    writeFileSync(layout.scopeFile, `${JSON.stringify({
      sha: SHA,
      branch: "main",
      builtAt: new Date().toISOString(),
      monorepo: true,
      manifestDirs: ["apps/web"],
    })}\n`)
    try {
      const read = await Effect.runPromise(readScopeMap(state, "example-org", "example-repo").pipe(Effect.provide(nodeServices)))
      expect(read?.monorepo).toBe(true)
      expect(read?.manifestDirs.has("apps/web")).toBe(true)
      writeFileSync(layout.scopeFile, `${JSON.stringify({
        sha: SHA,
        branch: "main",
        builtAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
        monorepo: true,
        manifestDirs: ["apps/web"],
      })}\n`)
      const aged = await Effect.runPromise(readScopeMap(state, "example-org", "example-repo").pipe(Effect.provide(nodeServices)))
      expect(aged?.monorepo).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("ls-tree builds the map and a truncated tree does not", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-tree-"))
    const state = join(root, "state")
    const layout = codeLayout(state, "example-org", "example-repo")
    if (layout === null) throw new Error("layout")
    mkdirSync(layout.bare, { recursive: true })
    const calls = { git: 0, tree: 0 }
    const logger = Layer.succeed(VaultLogger, { log: () => Effect.void })
    try {
      const built = await Effect.runPromise(refreshScopeMapAt(state, "example-org", "example-repo", gitOf("pnpm-workspace.yaml\0apps/web/package.json\0", calls), 1).pipe(
        Effect.provide(Layer.mergeAll(nodeServices, logger, fixedLists, query({ sha: SHA, paths: [], truncated: false }, calls))),
      ))
      expect(built?.monorepo).toBe(true)
      expect(built?.manifestDirs.has("apps/web")).toBe(true)
      expect(existsSync(layout.lastFetch)).toBe(true)
      expect(calls.git).toBeGreaterThan(0)
      expect(calls.tree).toBe(0)
      rmSync(layout.bare, { recursive: true, force: true })
      rmSync(layout.scopeFile, { force: true })
      const truncated = await Effect.runPromise(refreshScopeMap(state, "example-org", "example-repo", 1).pipe(
        Effect.provide(Layer.mergeAll(nodeServices, logger, fixedLists, query({ sha: SHA, paths: ["package.json"], truncated: true }, calls))),
      ))
      expect(truncated).toBeNull()
      const logged = readFileSync(join(state, LOG_FILE_NAME), "utf8")
      expect(logged.includes("ERROR")).toBe(false)
      expect(logged.includes("git tree is truncated")).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("without a clone, one tree response is the map and git is not started", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-api-"))
    const state = join(root, "state")
    const calls = { git: 0, tree: 0 }
    const logger = Layer.succeed(VaultLogger, { log: () => Effect.void })
    try {
      const built = await Effect.runPromise(refreshScopeMapAt(state, "example-org", "example-repo", gitOf("", calls), 1).pipe(
        Effect.provide(Layer.mergeAll(
          nodeServices,
          logger,
          fixedLists,
          query({ sha: SHA, paths: ["pnpm-workspace.yaml", "libs/util/go.mod"], truncated: false }, calls),
        )),
      ))
      expect(calls.git).toBe(0)
      expect(calls.tree).toBe(1)
      expect(built?.monorepo).toBe(true)
      expect(built?.manifestDirs.has("libs/util")).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
