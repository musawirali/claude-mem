/** The kind a changed file counts as. First matching pattern wins. */
export type FileKind = "lockfile" | "generated" | "migration" | "test" | "docs" | "config" | "code"

const LOCKFILE = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lock|Cargo\.lock|Gemfile\.lock|poetry\.lock|composer\.lock|go\.sum|Pipfile\.lock)$/
const GENERATED = /(^|\/)(generated|__generated__)(\/|$)|\.gen\.[^/]+$|\.generated\.[^/]+$/
const MIGRATION = /(^|\/)migrations(\/|$)|\.sql$/
const TEST = /(^|\/)(__tests__|tests?)(\/|$)|\.test\.|\.spec\.|_test\.[^/]+$/
const DOCS = /(^|\/)docs(\/|$)|\.md$/
const CONFIG = /(^|\/)\.github(\/|$)|(^|\/)Dockerfile$|\.ya?ml$|\.json$|\.toml$|\.config\.[^/]+$/

const ORDER: readonly { readonly kind: FileKind; readonly pattern: RegExp }[] = [
  { kind: "lockfile", pattern: LOCKFILE },
  { kind: "generated", pattern: GENERATED },
  { kind: "migration", pattern: MIGRATION },
  { kind: "test", pattern: TEST },
  { kind: "docs", pattern: DOCS },
  { kind: "config", pattern: CONFIG },
]

/**
 * Classifies a repo-relative path. Lockfiles beat config, and anything else is code.
 */
export function fileKind(file: string): FileKind {
  for (const entry of ORDER) {
    if (entry.pattern.test(file)) return entry.kind
  }
  return "code"
}
