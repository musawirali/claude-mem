import { Clock, Effect, FileSystem, Path } from "effect"
import type { PullRequestRecord } from "../domain/pull-request-record.ts"
import { projectKey } from "../identity/project-key.ts"
import { VaultLogger } from "../log/vault-logger.ts"
import type { HarvestedPr } from "../model/harvested-pr.ts"
import { fileLens } from "./file-lens.ts"
import { myVoice } from "./my-voice.ts"
import { projectNotes } from "./project-notes.ts"
import { readRepoLens } from "./read-lens.ts"
import { recentFeedback } from "./recent-feedback.ts"
import type { ContextExtras } from "./context-fields.ts"

/**
 * Memory lists for one pull request. `scopes` are that pull request's scopes with
 * `""` already removed, most changed files first. Empty means no scope was known.
 * A missing lens leaves the lens lists empty.
 */
export function loadContextMemory(
  vaultDir: string,
  record: PullRequestRecord,
  docs: readonly HarvestedPr[],
  scopes: readonly string[],
): Effect.Effect<ContextExtras, never, FileSystem.FileSystem | Path.Path | VaultLogger> {
  return Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis
    const today = new Date(nowMs).toISOString().slice(0, 10)
    const project = projectKey(record.owner, record.repo)
    const lens = yield* readRepoLens(vaultDir, project)
    const feedback = yield* recentFeedback(vaultDir, record.owner, record.repo, today, lens)
    const files = record.files.map((file) => file.path)
    const overlap = fileLens(lens?.document ?? null, docs, files, record.owner, record.repo, today, scopes)
    const notes = yield* projectNotes(vaultDir, record.owner, record.repo, scopes)
    return {
      recentFeedback: feedback,
      fileRules: overlap.fileRules,
      fileDecisions: overlap.fileDecisions,
      myVoice: myVoice(docs, record.owner, record.repo, record.number),
      projectNotes: notes,
    }
  })
}
