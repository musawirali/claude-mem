import { readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const HERE = dirname(fileURLToPath(import.meta.url))

/** Shared identity fixtures. Bash reads this same directory. */
export const FIXTURES = join(HERE, "../../../test/fixtures/project-identity")

/** One remote-order row. An empty key means no remote yields a project key. */
export interface RemoteOrderRow {
  readonly label: string
  readonly remotes: readonly { readonly name: string; readonly url: string }[]
  readonly ghResolved: readonly string[]
  readonly key: string
}

/**
 * Rows of `remote-order.tsv`. Empty columns stay empty. Split on tabs without collapsing them.
 */
export function remoteOrderRows(): readonly RemoteOrderRow[] {
  return readFileSync(join(FIXTURES, "remote-order.tsv"), "utf8").split("\n").flatMap(parseRemoteOrder)
}

/**
 * One remote-order row, or none for a comment or a blank line.
 */
function parseRemoteOrder(line: string): readonly RemoteOrderRow[] {
  const text = line.replace(/\r$/u, "")
  if (text === "" || text.startsWith("#")) return []
  const fields = text.split("\t")
  const label = fields[0]
  if (label === undefined || fields.length < 4) throw new Error(`remote-order row needs four columns: ${text}`)
  return [{
    label,
    remotes: parseRemotes(fields[1] ?? ""),
    ghResolved: parseList(fields[2] ?? ""),
    key: fields[3] ?? "",
  }]
}

/** `name=url` entries separated by `;`. The URL is everything after the first `=`. */
function parseRemotes(text: string): readonly { readonly name: string; readonly url: string }[] {
  if (text.length === 0) return []
  return text.split(";").map((entry) => {
    const eq = entry.indexOf("=")
    return { name: entry.slice(0, eq), url: entry.slice(eq + 1) }
  })
}

/** Comma-separated names. An empty column is an empty list. */
function parseList(text: string): readonly string[] {
  if (text.length === 0) return []
  return text.split(",")
}

/** One remote and the key it should produce. An empty key means the URL names nothing. */
export interface KeyRow {
  readonly url: string
  readonly key: string
}

/** One path in a fixture tree and the scope it should land in. */
export interface ScopeRow {
  readonly tree: string
  readonly path: string
  readonly scope: string
}

/**
 * Rows of `repo-keys.tsv`. A leading tab is an empty URL and is kept.
 */
export function keyRows(): readonly KeyRow[] {
  return readFileSync(join(FIXTURES, "repo-keys.tsv"), "utf8").split("\n").flatMap(parseKey)
}

/**
 * Rows of `scopes.tsv`. A path ending in `/` is a folder.
 */
export function scopeRows(): readonly ScopeRow[] {
  return readFileSync(join(FIXTURES, "scopes.tsv"), "utf8").split("\n").flatMap(parseScope)
}

/**
 * Every file under a fixture, including ignored folders. This stands in for `git ls-tree`.
 */
export function listRelative(root: string): readonly string[] {
  const files: string[] = []
  walkFiles(root, "", files)
  return files
}

/**
 * Reads only a root `package.json` or `Cargo.toml`.
 */
export function readRoot(root: string): (name: string) => string | undefined {
  return (name) => {
    if (name !== "package.json" && name !== "Cargo.toml") return undefined
    try {
      return readFileSync(join(root, name), "utf8")
    } catch {
      return undefined
    }
  }
}

/**
 * One key row, or none for a comment or a blank line.
 */
function parseKey(line: string): readonly KeyRow[] {
  const text = line.replace(/\r$/u, "")
  if (text === "" || text.startsWith("#")) return []
  const tab = text.indexOf("\t")
  if (tab < 0) throw new Error(`repo-keys row has no tab: ${text}`)
  return [{ url: text.slice(0, tab), key: text.slice(tab + 1) }]
}

/**
 * One scope row, or none for a comment or a blank line.
 */
function parseScope(line: string): readonly ScopeRow[] {
  const text = line.replace(/\r$/u, "")
  if (text === "" || text.startsWith("#")) return []
  const first = text.indexOf("\t")
  if (first < 0) throw new Error(`scopes row has no tab: ${text}`)
  const rest = text.slice(first + 1)
  const second = rest.indexOf("\t")
  if (second < 0) return [{ tree: text.slice(0, first), path: rest, scope: "" }]
  return [{ tree: text.slice(0, first), path: rest.slice(0, second), scope: rest.slice(second + 1) }]
}

/**
 * Files only. A directory named `package.json` is walked, not recorded as a file.
 */
function walkFiles(root: string, dir: string, files: string[]): void {
  const abs = dir === "" ? root : join(root, dir)
  for (const entry of readdirSync(abs, { withFileTypes: true })) {
    const rel = dir === "" ? entry.name : `${dir}/${entry.name}`
    if (entry.isDirectory()) walkFiles(root, rel, files)
    else if (entry.isFile()) files.push(rel)
  }
}
