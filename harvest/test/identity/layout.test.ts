import { describe, expect, test } from "bun:test"
import { cargoHasWorkspace, hasWorkspacesKey } from "../../src/identity/root-signals.ts"
import { layoutFromPaths, type RepoLayout } from "../../src/identity/layout.ts"
import type { IdentityLists } from "../../src/identity/lists.ts"
import { scopeOf, scopeOfDir } from "../../src/identity/scope.ts"

const LISTS: IdentityLists = {
  markers: new Set(["pnpm-workspace.yaml", "go.work"]),
  manifests: new Set(["package.json", "go.mod", "Cargo.toml"]),
}

const EMPTY: IdentityLists = { markers: new Set(), manifests: new Set() }

/**
 * Layout with a fixed answer for the two root files.
 */
function layout(paths: readonly string[], files: Readonly<Record<string, string>>, lists: IdentityLists): RepoLayout {
  return layoutFromPaths(paths, (name) => files[name], lists)
}

describe("layout", () => {
  test("empty lists stay at repo level and do not read root files", () => {
    let reads = 0
    const built = layoutFromPaths(["pnpm-workspace.yaml", "apps/web/package.json"], () => {
      reads += 1
      return '{"workspaces":["apps/*"]}'
    }, EMPTY)
    expect(built.monorepo).toBe(false)
    expect(built.manifestDirs.size).toBe(0)
    expect(reads).toBe(0)
    expect(scopeOfDir(built, "apps/web")).toBe("")
  })

  test("a root marker is a monorepo, and the outermost manifest wins", () => {
    const built = layout([
      "pnpm-workspace.yaml",
      "apps/web/package.json",
      "apps/web/cdk/package.json",
      "apps/web/dist/package.json",
      "node_modules/left-pad/package.json",
    ], {}, LISTS)
    expect(built.monorepo).toBe(true)
    expect(scopeOf(built, "apps/web/cdk/stack.ts")).toBe("apps/web")
    expect(scopeOf(built, "apps/web/dist/bundle.js")).toBe("apps/web")
    expect(scopeOf(built, "node_modules/left-pad/index.js")).toBe("")
    expect(scopeOfDir(built, "apps/web")).toBe("apps/web")
    expect(scopeOf(built, "apps/web")).toBe("")
  })

  test("workspaces must be a non-empty array or a non-empty packages list", () => {
    expect(hasWorkspacesKey('{"workspaces":["apps/*"]}')).toBe(true)
    expect(hasWorkspacesKey('{"workspaces":{"packages":["apps/*"]}}')).toBe(true)
    expect(hasWorkspacesKey('{"workspaces":[]}')).toBe(false)
    expect(hasWorkspacesKey('{"workspaces":{"packages":[]}}')).toBe(false)
    expect(hasWorkspacesKey('{"pnpm":{"workspaces":["apps/*"]}}')).toBe(false)
    expect(hasWorkspacesKey("{")).toBe(false)
    const array = layout(["apps/web/package.json"], { "package.json": '{"workspaces":["apps/*"]}' }, LISTS)
    const empty = layout(["apps/web/package.json"], { "package.json": '{"workspaces":[]}' }, LISTS)
    expect(array.monorepo).toBe(true)
    expect(empty.monorepo).toBe(false)
    expect(scopeOf(array, "apps/web/src/index.ts")).toBe("apps/web")
    expect(scopeOf(empty, "apps/web/src/index.ts")).toBe("")
  })

  test("only an exact [workspace] line counts", () => {
    expect(cargoHasWorkspace("[package]\n[workspace]\n")).toBe(true)
    expect(cargoHasWorkspace("[package]\r\n[workspace]   \r\n")).toBe(true)
    expect(cargoHasWorkspace("[package]\n [workspace]\n")).toBe(false)
    expect(cargoHasWorkspace("[package]\n[workspace.package]\n")).toBe(false)
    const cargo = layout(
      ["crates/util/Cargo.toml"],
      { "Cargo.toml": "[workspace]  \n" },
      LISTS,
    )
    expect(cargo.monorepo).toBe(true)
    expect(scopeOf(cargo, "crates/util/src/lib.rs")).toBe("crates/util")
  })
})
