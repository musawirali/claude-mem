import { Schema } from "effect"
import {
  BriefTag,
  DecisionId,
  IsoDate,
  NonNegativeInt,
  PositiveInt,
  PostOrigin,
  RuleId,
  RuleStatusName,
  SafeProject,
  ThreadStatus,
  TuningId,
  TuningKind,
} from "./ids.ts"

/** One brief point under a `## Brief` heading. */
export const BriefPoint = Schema.Struct({
  tag: BriefTag,
  text: Schema.String,
})

/** One brief section, in file order. */
export const BriefSection = Schema.Struct({
  date: IsoDate,
  points: Schema.Array(BriefPoint),
})

/** One comment from a posted `## Review` section. */
export const PostedComment = Schema.Struct({
  date: IsoDate,
  origin: PostOrigin,
  path: Schema.String.check(Schema.isNonEmpty()),
  line: PositiveInt,
  text: Schema.String,
})

/** A verdict body the classifier may treat as the engineer's words. */
export const BatchVerdict = Schema.Struct({
  date: IsoDate,
  state: Schema.String,
  body: Schema.String,
})

/** One comment inside a thread, pseudonymized. */
export const BatchComment = Schema.Struct({
  who: Schema.String,
  date: IsoDate,
  body: Schema.String,
})

/** One thread in the classifier input. */
export const BatchThread = Schema.Struct({
  path: Schema.String,
  line: NonNegativeInt,
  status: ThreadStatus,
  comments: Schema.Array(BatchComment),
})

/** One of my comments in the PR conversation, outside any thread. */
export const BatchMyComment = Schema.Struct({
  date: IsoDate,
  body: Schema.String,
})

/** One PR object in a batch input. Its canonical JSON is the processed hash. */
export const BatchPr = Schema.Struct({
  pr: PositiveInt,
  title: Schema.String,
  lastActivity: IsoDate,
  verdicts: Schema.Array(BatchVerdict),
  threads: Schema.Array(BatchThread),
  myComments: Schema.Array(BatchMyComment),
  briefs: Schema.Array(BriefSection),
  posted: Schema.Array(PostedComment),
})

/** The current lens, summarized so the classifier can reuse ids. */
export const BatchLens = Schema.Struct({
  rules: Schema.Array(Schema.Struct({
    id: RuleId,
    statement: Schema.String,
    status: RuleStatusName,
    prs: NonNegativeInt,
  })),
  decisions: Schema.Array(Schema.Struct({
    id: DecisionId,
    statement: Schema.String,
    date: IsoDate,
  })),
  tuning: Schema.Array(Schema.Struct({
    id: TuningId,
    kind: TuningKind,
    statement: Schema.String,
  })),
})

/** `<repo>-<k>.in.json`. */
export const BatchInput = Schema.Struct({
  repo: SafeProject,
  lens: BatchLens,
  prs: Schema.Array(BatchPr),
})

/** Decoded batch input. */
export type BatchInput = typeof BatchInput.Type

/** Decoded PR entry. */
export type BatchPr = typeof BatchPr.Type

/** Decoded lens summary. */
export type BatchLens = typeof BatchLens.Type

/** Decoded brief section. */
export type BriefSection = typeof BriefSection.Type

/** Decoded posted comment. */
export type PostedComment = typeof PostedComment.Type
