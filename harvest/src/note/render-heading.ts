import { MID_DOT, MINUS } from "../constants.ts"
import type { PullRequestRecord } from "../domain/pull-request-record.ts"
import { flatKey } from "../identity/project-key.ts"
import { oneLine } from "./one-line.ts"

/**
 * The note heading. One line, so a title with a line break cannot start a second heading.
 */
export function renderHeading(pr: PullRequestRecord): string {
  return `# PR #${pr.number}: ${oneLine(pr.title)}`
}

/**
 * The size line. The brief link is included only when that file already exists.
 */
export function renderMeta(pr: PullRequestRecord, briefExists: boolean): string {
  const brief = briefExists ? `[[${flatKey(pr.owner, pr.repo)}-pr-${pr.number}-brief|brief]] ${MID_DOT} ` : ""
  const stats = `+${pr.additions} ${MINUS}${pr.deletions} in ${pr.changedFiles} files`
  return `${brief}${stats} ${MID_DOT} ${pr.state}`
}
