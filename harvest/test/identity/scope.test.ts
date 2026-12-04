import { join } from "node:path"
import { describe, expect, test } from "bun:test"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect, Layer } from "effect"
import { layoutOnDisk } from "../../src/identity/disk.ts"
import { layoutFromPaths, type RepoLayout } from "../../src/identity/layout.ts"
import { IdentityListsLive, IdentityListsService } from "../../src/identity/lists.ts"
import { VaultLogger } from "../../src/log/vault-logger.ts"
import { scopeOf, scopeOfDir, scopeOfFile } from "../../src/identity/scope.ts"
import { FIXTURES, listRelative, readRoot, scopeRows, type ScopeRow } from "./fixtures.ts"

/** Trees whose root marker or workspace file makes them a monorepo. */
const MONOREPOS = new Set(["tree", "tree-workspaces", "tree-cargo"])

/**
 * Scope the table asks for. A trailing slash is a folder.
 */
function scoped(layout: RepoLayout, path: string): string {
  return path.endsWith("/") ? scopeOfDir(layout, path) : scopeOfFile(layout, path)
}

/**
 * Groups fixture rows by tree name.
 */
function byTree(rows: readonly ScopeRow[]): ReadonlyMap<string, readonly ScopeRow[]> {
  const groups = new Map<string, ScopeRow[]>()
  for (const row of rows) {
    const list = groups.get(row.tree) ?? []
    list.push(row)
    groups.set(row.tree, list)
  }
  return groups
}

describe("fixture scopes", () => {
  test("disk and path layouts agree with scopes.tsv", async () => {
    const quiet = Layer.succeed(VaultLogger, { log: () => Effect.void })
    const lists = await Effect.runPromise(Effect.gen(function* () {
      return yield* IdentityListsService
    }).pipe(Effect.provide(IdentityListsLive), Effect.provide(Layer.mergeAll(nodeServices, quiet))))
    const groups = byTree(scopeRows())
    expect(groups.size).toBe(5)
    for (const [tree, rows] of groups) {
      const root = join(FIXTURES, tree)
      const disk = await Effect.runPromise(layoutOnDisk(root, lists).pipe(Effect.provide(nodeServices)))
      const fromPaths = layoutFromPaths(listRelative(root), readRoot(root), lists)
      expect(disk.monorepo).toBe(MONOREPOS.has(tree))
      expect(fromPaths.monorepo).toBe(disk.monorepo)
      for (const row of rows) {
        expect(scoped(disk, row.path)).toBe(row.scope)
        expect(scoped(fromPaths, row.path)).toBe(row.scope)
        if (!row.path.endsWith("/")) expect(scopeOf(disk, row.path)).toBe(row.scope)
      }
    }
  })
})
