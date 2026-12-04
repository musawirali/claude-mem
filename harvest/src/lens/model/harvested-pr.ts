import { Schema } from "effect"
import { PositiveInt, SafeRepo } from "./ids.ts"

/**
 * One comment inside a harvested thread or issue-comment list.
 * `who` is already pseudonymized by the harvester.
 */
export const HarvestedComment = Schema.Struct({
  who: Schema.String,
  createdAt: Schema.String,
  body: Schema.String,
})

/** A review the engineer submitted. Other authors are ignored when building verdicts. */
export const HarvestedReview = Schema.Struct({
  author: Schema.String,
  state: Schema.String,
  submittedAt: Schema.String,
  body: Schema.String,
})

/** One changed file. Only the path is read when a decision's scopes are computed. */
export const HarvestedFile = Schema.Struct({
  path: Schema.String,
})

/** A review thread kept because the engineer wrote in it. */
export const HarvestedThread = Schema.Struct({
  path: Schema.String,
  line: Schema.NullOr(Schema.Int),
  isResolved: Schema.Boolean,
  isOutdated: Schema.Boolean,
  comments: Schema.Array(HarvestedComment),
})

/**
 * The lens's view of `<state>/harvest/<owner>/<repo>-<n>.json`.
 * Excess keys are ignored so the harvester can store more than the lens reads.
 * It matches the fields lens reads from harvest's `src/model/harvested-pr.ts`. Extra fields are ignored.
 */
export const HarvestedPr = Schema.Struct({
  owner: Schema.String,
  repo: SafeRepo,
  number: PositiveInt,
  title: Schema.String,
  myLastActivity: Schema.String,
  reviews: Schema.Array(HarvestedReview),
  threads: Schema.Array(HarvestedThread),
  issueComments: Schema.Array(HarvestedComment),
  files: Schema.optional(Schema.Array(HarvestedFile)),
})

/** Decoded harvested PR. */
export type HarvestedPr = typeof HarvestedPr.Type

/** Decoded harvested thread. Line nullability is still present here. */
export type HarvestedThread = typeof HarvestedThread.Type

/** A thread line the batch input can store. Null and negatives become 0. */
export const storedLine = (line: number | null): number =>
  line === null || line < 0 ? 0 : line
