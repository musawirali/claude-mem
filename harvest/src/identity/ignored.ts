/**
 * Folders that stop a scope walk. The folder itself is not a scope, and nothing
 * inside it is either. A scope already found above it still counts. CONTRACTS §9b.
 */
export const IGNORED_DIRS: ReadonlySet<string> = new Set([
  "node_modules",
  "vendor",
  ".git",
  "dist",
  "build",
  "target",
  ".venv",
  "__pycache__",
])

/**
 * True when any segment is an ignored folder name.
 * A file whose own name is one of those names is treated the same way.
 */
export function pathIgnored(rel: string): boolean {
  return rel.split("/").some((part) => IGNORED_DIRS.has(part))
}
