import { Schema } from "effect"

/**
 * One comment inside a harvested thread or issue-comment list.
 * `who` is already pseudonymized: `me`, `author`, `reviewer-N`, or a bot login.
 */
export const HarvestedComment = Schema.Struct({
  who: Schema.String,
  createdAt: Schema.String,
  body: Schema.String,
})

/** A review the engineer submitted. `author` is `me` after pseudonymizing. */
export const HarvestedReview = Schema.Struct({
  author: Schema.String,
  state: Schema.String,
  submittedAt: Schema.String,
  body: Schema.String,
})

/**
 * A review thread kept because the engineer wrote in it.
 * `diffHunk` is extra; lens ignores fields it does not name.
 */
export const HarvestedThread = Schema.Struct({
  path: Schema.String,
  line: Schema.NullOr(Schema.Int),
  isResolved: Schema.Boolean,
  isOutdated: Schema.Boolean,
  comments: Schema.Array(HarvestedComment),
  diffHunk: Schema.optional(Schema.NullOr(Schema.String)),
})

/** One changed file stored beside the learning input. */
export const HarvestedFile = Schema.Struct({
  path: Schema.String,
  additions: Schema.Int,
  deletions: Schema.Int,
})

/**
 * `<state>/harvest/<owner>/<repo>-<n>.json`.
 * Lens reads owner, repo, number, title, myLastActivity, reviews, threads, and issueComments.
 * The other fields are for context, queue, and the note. Excess keys are ignored on decode.
 */
export const HarvestedPr = Schema.Struct({
  owner: Schema.String,
  repo: Schema.String,
  number: Schema.Int,
  title: Schema.String,
  url: Schema.optional(Schema.String),
  state: Schema.optional(Schema.String),
  myVerdict: Schema.optional(Schema.String),
  myLastActivity: Schema.String,
  additions: Schema.optional(Schema.Int),
  deletions: Schema.optional(Schema.Int),
  changedFiles: Schema.optional(Schema.Int),
  baseRefName: Schema.optional(Schema.String),
  files: Schema.optional(Schema.Array(HarvestedFile)),
  reviews: Schema.Array(HarvestedReview),
  threads: Schema.Array(HarvestedThread),
  issueComments: Schema.Array(HarvestedComment),
})

/** Decoded harvested pull request. */
export type HarvestedPr = typeof HarvestedPr.Type

/** Decoded harvested thread. */
export type HarvestedThread = typeof HarvestedThread.Type

/** Decoded harvested comment. */
export type HarvestedComment = typeof HarvestedComment.Type
