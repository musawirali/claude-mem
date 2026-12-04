import { Effect } from "effect"
import type { FileSystem } from "effect/FileSystem"
import type { Path } from "effect/Path"
import type { CodeBlock } from "../code/code-block.ts"
import type { PullRequestRecord } from "../domain/pull-request-record.ts"
import { VaultWriteError } from "../errors/vault-write-error.ts"
import { repoKey } from "../identity/repo-key.ts"
import { atomicWrite } from "../vault/atomic-write.ts"

/**
 * Writes `<state>/briefs/<owner>/<key>-<n>.meta.json`. Empty scopes when `code` is null.
 * `""` is dropped. A name that is not a path segment writes nothing.
 */
export function writeBriefMeta(
  fs: FileSystem,
  path: Path,
  stateDir: string,
  record: PullRequestRecord,
  code: CodeBlock | null,
): Effect.Effect<void, VaultWriteError> {
  const owner = repoKey(record.owner)
  const key = repoKey(record.repo)
  if (owner.length === 0 || key.length === 0) return Effect.void
  const target = path.join(stateDir, "briefs", owner, `${key}-${record.number}.meta.json`)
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
