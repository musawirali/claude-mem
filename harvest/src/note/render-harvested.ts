import type { NoteState } from "../domain/note-state.ts"
import type { PullRequestRecord } from "../domain/pull-request-record.ts"
import type { HarvestedActivity } from "../domain/harvested-activity.ts"
import { isReviewVerdict } from "../domain/review-verdict.ts"
import { threadStatus } from "../domain/thread-status.ts"
import type { HarvestedComment, HarvestedPr } from "../model/harvested-pr.ts"
import { utcDay } from "./utc-day.ts"
import { renderNote } from "./render-note.ts"

/**
 * The note state stored on a harvested document, or `open` when it is missing.
 */
function noteStateOf(value: string | undefined): NoteState {
  if (value === "merged" || value === "closed" || value === "open") return value
  return "open"
}

/**
 * A pull-request record with just the fields the note renderer reads.
 */
function recordOf(doc: HarvestedPr): PullRequestRecord {
  return {
    owner: doc.owner,
    repo: doc.repo,
    number: doc.number,
    title: doc.title,
    url: doc.url ?? "",
    state: noteStateOf(doc.state),
    authorLogin: "author",
    baseRefName: doc.baseRefName ?? "",
    headRefName: "",
    headSha: "",
    body: "",
    isDraft: false,
    createdAt: "",
    updatedAt: "",
    labels: [],
    ciState: "NONE",
    ciFailing: [],
    commits: [],
    additions: doc.additions ?? 0,
    deletions: doc.deletions ?? 0,
    changedFiles: doc.changedFiles ?? (doc.files ?? []).length,
    files: doc.files ?? [],
    reviews: [],
    threads: [],
    issueComments: [],
  }
}

/**
 * A stored timestamp as a UTC day, or the first ten characters when it is not a date.
 */
function dayOf(value: string): string {
  return utcDay(value) ?? value.slice(0, 10)
}

/**
 * The verdict the note prints. An unknown stored value becomes `NONE`.
 */
function verdictOf(doc: HarvestedPr): HarvestedActivity["verdict"] {
  return doc.myVerdict !== undefined && isReviewVerdict(doc.myVerdict) ? doc.myVerdict : "NONE"
}

/**
 * Reviews in the shape the note sections already print.
 */
function reviewViews(doc: HarvestedPr): HarvestedActivity["reviews"] {
  return doc.reviews.map((review) => ({
    at: dayOf(review.submittedAt),
    submittedAt: review.submittedAt,
    state: review.state,
    body: review.body,
  }))
}

/**
 * Comments in the shape the note sections already print.
 */
function speechViews(comments: readonly HarvestedComment[]): HarvestedActivity["issueComments"] {
  return comments.map((comment) => ({
    who: comment.who,
    at: dayOf(comment.createdAt),
    createdAt: comment.createdAt,
    body: comment.body,
  }))
}

/**
 * Threads in the shape the note sections already print.
 */
function threadViews(doc: HarvestedPr): HarvestedActivity["threads"] {
  return doc.threads.map((thread) => ({
    id: thread.path,
    path: thread.path,
    line: thread.line,
    isResolved: thread.isResolved,
    isOutdated: thread.isOutdated,
    status: threadStatus(thread),
    diffHunk: thread.diffHunk ?? null,
    comments: speechViews(thread.comments),
  }))
}

/**
 * The activity view the existing section renderers already know how to print.
 */
function activityOf(doc: HarvestedPr): HarvestedActivity {
  return {
    verdict: verdictOf(doc),
    lastActivity: doc.myLastActivity,
    reviews: reviewViews(doc),
    threads: threadViews(doc),
    issueComments: speechViews(doc.issueComments),
  }
}

/**
 * Renders a note from harvested JSON. The brief link is omitted unless that file exists.
 */
export function renderHarvested(doc: HarvestedPr, briefExists: boolean): string {
  return renderNote(recordOf(doc), activityOf(doc), briefExists)
}
