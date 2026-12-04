/** A review that only comments. GitHub requires a body for COMMENT. */
export const EVENT_COMMENT: "COMMENT" = "COMMENT"

/** Approve the pull request. A body and comments are optional. */
export const EVENT_APPROVE: "APPROVE" = "APPROVE"

/** Request changes. GitHub requires a body for REQUEST_CHANGES. */
export const EVENT_REQUEST_CHANGES: "REQUEST_CHANGES" = "REQUEST_CHANGES"

/** COMMENT and REQUEST_CHANGES with no summary. Exit 2, before any GitHub call. */
export const SUMMARY_REQUIRED = "a COMMENT or REQUEST_CHANGES review needs a [summary] line"

/** Owner or repo is `.` or `..`. Exit 2. The brief path would leave `20-Projects/`. */
export const PR_REF_UNSAFE = "pull request ref is not safe"

/** The comment was posted as the brief drafted it. */
export const ORIGIN_BRIEF: "brief" = "brief"

/** The engineer edited a brief draft before posting. */
export const ORIGIN_EDITED: "edited" = "edited"

/** The engineer wrote this comment. */
export const ORIGIN_MINE: "mine" = "mine"

/** Inline comments anchor to the new side of the diff. */
export const SIDE_RIGHT: "RIGHT" = "RIGHT"

/** REST actor typename for a human account. Bots are not the logged-in user. */
export const ACTOR_USER: "User" = "User"

/** The brief has no `## Review` section. Exit 2. */
export const NO_REVIEW_SECTION = "no review section"

/** The latest review section already contains `[posted]`. Exit 2. */
export const REVIEW_ALREADY_POSTED = "review was already posted"

/** A `- [post]` line does not match the brief contract. Exit 2. */
export const POST_LINE_INVALID = "post line does not parse"

/** More than one `- [summary]` line in the latest review section. Exit 2. */
export const SUMMARY_REPEATED = "review has more than one summary"

/** A `- [summary]` line has no text. Exit 2. */
export const SUMMARY_INVALID = "summary line does not parse"

/** `--event` is not COMMENT, APPROVE or REQUEST_CHANGES. Exit 2. */
export const EVENT_INVALID = "--event must be COMMENT, APPROVE, or REQUEST_CHANGES"

/** The post command was run without `--event`. Exit 2. */
export const EVENT_MISSING = "missing --event"

/** Page size for `GET pulls/<n>/files`. GitHub's maximum is 100. */
export const PULL_FILES_PAGE_SIZE = 100

/** Stop after this many file pages. 30 pages is GitHub's 3,000 file cap. */
export const PULL_FILES_MAX_PAGES = 30
