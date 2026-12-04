import { VOICE_LIMIT, VOICE_MAX_CHARS, VOICE_MIN_CHARS } from "../constants.ts"
import { sameProject } from "../identity/project-key.ts"
import type { HarvestedComment, HarvestedPr } from "../model/harvested-pr.ts"
import type { MyVoice } from "./context-fields.ts"

/** One comment that is long enough to imitate. */
interface VoiceLine {
  readonly pr: number
  readonly at: string
  readonly body: string
}

/**
 * One comment per other pull request in this repo, newest first. This pull request is left out.
 */
export function myVoice(docs: readonly HarvestedPr[], owner: string, repo: string, number: number): readonly MyVoice[] {
  const lines = docs.flatMap((doc) => sameProject(doc.owner, doc.repo, owner, repo) && doc.number !== number ? newestLine(doc) : [])
  lines.sort((left, right) => right.at.localeCompare(left.at) || right.pr - left.pr)
  return lines.slice(0, VOICE_LIMIT).map((line) => ({ pr: line.pr, body: line.body }))
}

/**
 * The newest qualifying comment on this pull request, or nothing.
 */
function newestLine(doc: HarvestedPr): readonly VoiceLine[] {
  const lines = mine(doc).flatMap((comment) => voiceLine(doc.number, comment))
  lines.sort((left, right) => right.at.localeCompare(left.at))
  const first = lines[0]
  return first === undefined ? [] : [first]
}

/**
 * Thread comments and issue comments written by me.
 */
function mine(doc: HarvestedPr): readonly HarvestedComment[] {
  return [
    ...doc.issueComments.filter((comment) => comment.who === "me"),
    ...doc.threads.flatMap((thread) => thread.comments.filter((comment) => comment.who === "me")),
  ]
}

/**
 * A trimmed comment of at least the minimum length, cut at the maximum.
 */
function voiceLine(pr: number, comment: HarvestedComment): readonly VoiceLine[] {
  const body = comment.body.trim()
  if (body.length < VOICE_MIN_CHARS) return []
  return [{ pr, at: comment.createdAt, body: body.slice(0, VOICE_MAX_CHARS) }]
}
