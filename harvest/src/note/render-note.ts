import type { HarvestedActivity } from "../domain/harvested-activity.ts"
import type { PullRequestRecord } from "../domain/pull-request-record.ts"
import { renderIssueComments } from "./render-comments.ts"
import { renderFiles } from "./render-files.ts"
import { renderFrontmatter } from "./render-frontmatter.ts"
import { renderHeading, renderMeta } from "./render-heading.ts"
import { renderThreads } from "./render-threads.ts"
import { renderVerdicts } from "./render-verdicts.ts"

/**
 * Renders the whole note. The same input always returns the same bytes.
 */
export function renderNote(pr: PullRequestRecord, activity: HarvestedActivity, briefExists: boolean): string {
  const sections = [
    renderHeading(pr),
    renderMeta(pr, briefExists),
    renderVerdicts(activity.reviews),
    renderThreads(activity.threads),
    renderIssueComments(activity.issueComments),
    renderFiles(pr.files),
  ].filter((section) => section.length > 0)
  return `${renderFrontmatter(pr, activity)}\n${sections.join("\n\n")}\n`
}
