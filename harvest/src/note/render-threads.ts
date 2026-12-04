import { MID_DOT } from "../constants.ts"
import type { SpeechView, ThreadView } from "../domain/harvested-activity.ts"
import { bullet } from "./bullet.ts"
import { cutBody } from "./cut-body.ts"
import { lastHunkLines } from "./last-hunk-lines.ts"

/**
 * One comment row. `who` is already `me` or a login.
 */
function renderSpeech(speech: SpeechView): string {
  return bullet(`**${speech.who}** ${speech.at}: `, cutBody(speech.body))
}

/**
 * One thread: location, the tail of the diff hunk, then every remaining comment.
 */
function renderThread(thread: ThreadView): string {
  const line = thread.line === null ? thread.path : `${thread.path}:${thread.line}`
  const heading = `### \`${line}\` ${MID_DOT} ${thread.status}`
  const hunk = thread.diffHunk === null || thread.diffHunk.length === 0
    ? ""
    : `\`\`\`diff\n${lastHunkLines(thread.diffHunk)}\n\`\`\``
  const comments = thread.comments.map(renderSpeech)
  return [heading, hunk, ...comments].filter((part) => part.length > 0).join("\n")
}

/**
 * Threads I joined. The section is left out when there are none.
 */
export function renderThreads(threads: readonly ThreadView[]): string {
  if (threads.length === 0) return ""
  return `## My threads\n${threads.map(renderThread).join("\n\n")}`
}
