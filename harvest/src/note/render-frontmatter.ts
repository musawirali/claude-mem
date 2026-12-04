import type { HarvestedActivity } from "../domain/harvested-activity.ts"
import type { PullRequestRecord } from "../domain/pull-request-record.ts"
import { projectKey } from "../identity/project-key.ts"
import { oneLine } from "./one-line.ts"
import { quoteYaml, yamlScalar } from "./yaml-quote.ts"

/**
 * Renders the frontmatter. There is no author login and no harvest timestamp.
 * The title is always quoted because it contains a colon.
 */
export function renderFrontmatter(pr: PullRequestRecord, activity: HarvestedActivity): string {
  const title = quoteYaml(`PR #${pr.number}: ${oneLine(pr.title)}`)
  const lines = [
    "---",
    `title: ${title}`,
    "type: pr-review",
    `project: ${yamlScalar(projectKey(pr.owner, pr.repo))}`,
    `repo: ${yamlScalar(`${pr.owner}/${pr.repo}`)}`,
    `pr: ${pr.number}`,
    `url: ${yamlScalar(pr.url)}`,
    `state: ${pr.state}`,
    `my_verdict: ${activity.verdict}`,
    `my_last_activity: ${activity.lastActivity}`,
    "tags: [review]",
    "---",
    "",
  ]
  return lines.join("\n")
}
