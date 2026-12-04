import { RELATED_COMMENT_CHARS, RELATED_LIMIT } from "../constants.ts"
import { threadStatus } from "../domain/thread-status.ts"
import type { HarvestedPr, HarvestedThread } from "../model/harvested-pr.ts"
import { cutTo } from "../note/cut-body.ts"
import { sameProject } from "../identity/project-key.ts"
import { noteRelativePath } from "../vault/note-path.ts"
import { relatedScore } from "./related-score.ts"

/** One related note, with my threads on the overlapping files only. */
export interface RelatedNote {
  readonly path: string
  readonly pr: number
  readonly overlap: number
  readonly myVerdict: string
  readonly threads: readonly {
    readonly path: string
    readonly line: number
    readonly status: "resolved" | "open" | "outdated"
    readonly comments: readonly { readonly who: string; readonly body: string }[]
  }[]
}

/**
 * Threads whose file is in the shared set. Comments are cut for the brief.
 */
function overlappingThreads(threads: readonly HarvestedThread[], shared: ReadonlySet<string>): RelatedNote["threads"] {
  return threads.flatMap((thread) => {
    if (!shared.has(thread.path)) return []
    return [{
      path: thread.path,
      line: thread.line ?? 0,
      status: threadStatus(thread),
      comments: thread.comments.map((comment) => ({ who: comment.who, body: cutTo(comment.body, RELATED_COMMENT_CHARS) })),
    }]
  })
}

/**
 * The top related harvested pull requests in the same repo. Score, then my last activity.
 */
export function rankRelated(current: HarvestedPr, others: readonly HarvestedPr[]): readonly RelatedNote[] {
  const currentFiles = (current.files ?? []).map((file) => file.path)
  const currentSet = new Set(currentFiles)
  const ranked = others.flatMap((other) => {
    if (!sameProject(other.owner, other.repo, current.owner, current.repo) || other.number === current.number) return []
    const files = (other.files ?? []).map((file) => file.path)
    const overlap = relatedScore(currentFiles, files)
    if (overlap <= 0) return []
    const shared = new Set(files.filter((file) => currentSet.has(file)))
    return [{
      path: noteRelativePath(other.owner, other.repo, other.number),
      pr: other.number,
      overlap,
      myVerdict: other.myVerdict ?? "NONE",
      threads: overlappingThreads(other.threads, shared),
      activity: other.myLastActivity,
    }]
  })
  ranked.sort((left, right) => right.overlap - left.overlap || (left.activity < right.activity ? 1 : left.activity > right.activity ? -1 : 0))
  return ranked.slice(0, RELATED_LIMIT).map(({ activity: _activity, ...note }) => note)
}
