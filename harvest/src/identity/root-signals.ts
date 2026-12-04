import { CARGO_TOML, CARGO_WORKSPACE_LINE, PACKAGE_JSON, WORKSPACES_KEY } from "./constants.ts"

/**
 * True when the root `package.json` has a non-empty workspaces list,
 * or the root `Cargo.toml` has a `[workspace]` line.
 */
export function workspaceRoot(readRootFile: (name: string) => string | undefined): boolean {
  const pkg = readRootFile(PACKAGE_JSON)
  if (pkg !== undefined && hasWorkspacesKey(pkg)) return true
  const cargo = readRootFile(CARGO_TOML)
  return cargo !== undefined && cargoHasWorkspace(cargo)
}

/**
 * True when `workspaces` is a non-empty array, or an object with a non-empty `packages` array.
 * An empty array is not a monorepo. Invalid JSON is not one either. `unknown` stops at this decode.
 */
export function hasWorkspacesKey(text: string): boolean {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return false
  }
  if (!isRecord(value) || !Object.hasOwn(value, WORKSPACES_KEY)) return false
  const workspaces = value[WORKSPACES_KEY]
  if (nonEmptyArray(workspaces)) return true
  if (!isRecord(workspaces)) return false
  return nonEmptyArray(workspaces["packages"])
}

/**
 * True for an array of at least one entry.
 */
function nonEmptyArray(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0
}

/**
 * True for an object that is not an array. JSON `null` is not a record.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * True when a line is `[workspace]` once trailing whitespace is removed. A leading space does not count.
 */
export function cargoHasWorkspace(text: string): boolean {
  return text.split(/\r?\n/u).some((line) => line.replace(/[ \t]+$/u, "") === CARGO_WORKSPACE_LINE)
}
