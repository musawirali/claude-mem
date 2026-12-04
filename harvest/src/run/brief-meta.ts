import { Effect } from "effect"
import type { FileSystem } from "effect/FileSystem"
import type { Path } from "effect/Path"
import type { CodeBlock } from "../code/code-block.ts"
import type { PullRequestRecord } from "../domain/pull-request-record.ts"
import { VaultWriteError } from "../errors/vault-write-error.ts"
import { parseProjectKey, projectKey } from "../identity/project-key.ts"
import { atomicWrite } from "../vault/atomic-write.ts"

/**
 * Writes `<state>/briefs/<owner>/<key>-<n>.meta.json`. Empty scopes when `code` is null.
 * `key` is the lowercase project key. `repo` keeps the casing GitHub returned.
 */
export function writeBriefMeta(
  fs: FileSystem,
  path: Path,
  stateDir: string,
  record: PullRequestRecord,
  code: CodeBlock | null,
): Effect.Effect<void, VaultWriteError> {
  const key = projectKey(record.owner, record.repo)
  const parts = parseProjectKey(key)
  if (parts === null) return Effect.void
  const target = path.join(stateDir, "briefs", parts.owner, `${parts.repo}-${record.number}.meta.json`)
  const scopes = code === null ? [] : code.scopes.map((scope) => scope.path).filter((scope) => scope.length > 0)
  const body = `${JSON.stringify({
    repo: `${record.owner}/${record.repo}`,
    key,
    number: record.number,
    headSha: record.headSha,
    scopes,
  })}\n`
  return atomicWrite(fs, path, target, body)
}
