import { Schema } from "effect"
import {
  EVENT_APPROVE,
  EVENT_COMMENT,
  EVENT_REQUEST_CHANGES,
  ORIGIN_BRIEF,
  ORIGIN_EDITED,
  ORIGIN_MINE,
  SIDE_RIGHT,
} from "./constants.ts"

/** Where a posted comment came from. */
export const ReviewOrigin = Schema.Literals([ORIGIN_BRIEF, ORIGIN_EDITED, ORIGIN_MINE])

/** Decoded origin. */
export type ReviewOrigin = typeof ReviewOrigin.Type

/** The three review events GitHub accepts. */
export const ReviewEvent = Schema.Literals([EVENT_COMMENT, EVENT_APPROVE, EVENT_REQUEST_CHANGES])

/** Decoded review event. */
export type ReviewEvent = typeof ReviewEvent.Type

/** One `[post]` line from the latest review section. */
export const ReviewComment = Schema.Struct({
  path: Schema.String,
  line: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  origin: ReviewOrigin,
  text: Schema.String,
})

/** Decoded `[post]` line. */
export type ReviewComment = typeof ReviewComment.Type

/** The latest `## Review` section, after it has been accepted. */
export const ParsedReview = Schema.Struct({
  date: Schema.String,
  summary: Schema.NullOr(Schema.String),
  comments: Schema.Array(ReviewComment),
})

/** Decoded review section. */
export type ParsedReview = typeof ParsedReview.Type

/** One inline comment on the new side of a hunk. */
export const InlineComment = Schema.Struct({
  path: Schema.String,
  line: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  side: Schema.Literals([SIDE_RIGHT]),
  body: Schema.String,
})

/** Decoded inline comment sent to GitHub. */
export type InlineComment = typeof InlineComment.Type

/** JSON body of `POST pulls/<n>/reviews`. */
export const ReviewRequest = Schema.Struct({
  commit_id: Schema.String,
  event: ReviewEvent,
  body: Schema.String,
  comments: Schema.Array(InlineComment),
})

/** Decoded review request. */
export type ReviewRequest = typeof ReviewRequest.Type

/** The fields of a created review that `post` prints. */
export const GithubReview = Schema.Struct({
  id: Schema.Int,
  html_url: Schema.String,
})

/** Decoded GitHub review. */
export type GithubReview = typeof GithubReview.Type

/** Stdout of a successful `post`. */
export const PostResult = Schema.Struct({
  url: Schema.String,
  id: Schema.Int,
  event: ReviewEvent,
  headSha: Schema.String,
  inline: Schema.Int,
  inBody: Schema.Int,
})

/** Decoded stdout object. */
export type PostResult = typeof PostResult.Type
