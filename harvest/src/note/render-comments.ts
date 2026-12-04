import type { SpeechView } from "../domain/harvested-activity.ts"
import { bullet } from "./bullet.ts"
import { cutBody } from "./cut-body.ts"

/**
 * Conversation comments I wrote outside a review thread.
 */
export function renderIssueComments(comments: readonly SpeechView[]): string {
  if (comments.length === 0) return ""
  const lines = comments.map((comment) => bullet(`${comment.at}: `, cutBody(comment.body)))
  return `## My other comments\n${lines.join("\n")}`
}
