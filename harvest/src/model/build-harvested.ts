import type { PullRequestRecord } from "../domain/pull-request-record.ts"
import type { HarvestedActivity, SpeechView } from "../domain/harvested-activity.ts"
import type { HarvestedPr } from "./harvested-pr.ts"
import { pseudonymize } from "../note/pseudonymize.ts"
import { selectActivity } from "../run/select-activity.ts"

/**
 * Identity, size, and the verdict. Files and speech are added by the caller.
 */
function harvestedHead(pr: PullRequestRecord, title: string, activity: HarvestedActivity): Pick<
  HarvestedPr,
  "owner" | "repo" | "number" | "title" | "url" | "state" | "myVerdict" | "myLastActivity" | "additions" | "deletions" | "changedFiles" | "baseRefName"
> {
  return {
    owner: pr.owner,
    repo: pr.repo,
    number: pr.number,
    title,
    url: pr.url,
    state: pr.state,
    myVerdict: activity.verdict,
    myLastActivity: activity.lastActivity,
    additions: pr.additions,
    deletions: pr.deletions,
    changedFiles: pr.changedFiles,
    baseRefName: pr.baseRefName,
  }
}

/**
 * Changed files, without the kind the brief adds later.
 */
function harvestedFiles(pr: PullRequestRecord): NonNullable<HarvestedPr["files"]> {
  return pr.files.map((file) => ({ path: file.path, additions: file.additions, deletions: file.deletions }))
}

/**
 * My reviews, stored with the literal author `me`.
 */
function harvestedReviews(activity: HarvestedActivity): HarvestedPr["reviews"] {
  return activity.reviews.map((review) => ({
    author: "me",
    state: review.state,
    submittedAt: review.submittedAt,
    body: review.body,
  }))
}

/**
 * One comment list. Threads and issue comments share this shape.
 */
function harvestedComments(comments: readonly SpeechView[]): HarvestedPr["issueComments"] {
  return comments.map((comment) => ({ who: comment.who, createdAt: comment.createdAt, body: comment.body }))
}

/**
 * Threads I took part in, including the scrubbed diff hunk.
 */
function harvestedThreads(activity: HarvestedActivity): HarvestedPr["threads"] {
  return activity.threads.map((thread) => ({
    path: thread.path,
    line: thread.line,
    isResolved: thread.isResolved,
    isOutdated: thread.isOutdated,
    diffHunk: thread.diffHunk,
    comments: harvestedComments(thread.comments),
  }))
}

/**
 * Builds the harvested JSON for one pull request, or null when I left nothing after bot filtering.
 * Bodies are scrubbed and pseudonymized before they are stored.
 */
export function buildHarvested(
  pr: PullRequestRecord,
  me: string,
  ignore: ReadonlySet<string>,
  scrub: (text: string) => string,
): HarvestedPr | null {
  const hidden = pseudonymize(pr, me, ignore, scrub)
  const activity = selectActivity(hidden, "me", ignore)
  if (activity === null) return null
  return {
    ...harvestedHead(pr, hidden.title, activity),
    files: harvestedFiles(pr),
    reviews: harvestedReviews(activity),
    threads: harvestedThreads(activity),
    issueComments: harvestedComments(activity.issueComments),
  }
}
