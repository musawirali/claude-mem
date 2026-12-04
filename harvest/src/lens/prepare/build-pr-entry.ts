import { ME } from "../constants.ts"
import { cutBody } from "../cut-body.ts"
import { normalizeUtcDate } from "../dates.ts"
import type { BriefSection, PostedComment } from "../model/batch-input.ts"
import type { BatchPr } from "../model/batch-input.ts"
import { storedLine } from "../model/harvested-pr.ts"
import type { HarvestedPr, HarvestedThread } from "../model/harvested-pr.ts"

/** Why a harvested PR could not become a batch entry. */
export interface BuildFailure {
  readonly field: string
  readonly value: string
}

/**
 * Builds one §6b PR entry. Bodies are cut. Dates that do not normalize fail the build.
 */
export const buildPrEntry = (
  harvested: HarvestedPr,
  briefs: readonly BriefSection[],
  posted: readonly PostedComment[],
): { readonly _tag: "Ok"; readonly entry: BatchPr } | { readonly _tag: "BadDate"; readonly failure: BuildFailure } => {
  const lastActivity = normalizeUtcDate(harvested.myLastActivity)
  if (lastActivity === undefined) {
    return bad("myLastActivity", harvested.myLastActivity)
  }
  return assemble(harvested, briefs, posted, lastActivity)
}

/** Maps the harvested sections and builds the entry, stopping at the first bad date. */
const assemble = (
  harvested: HarvestedPr,
  briefs: readonly BriefSection[],
  posted: readonly PostedComment[],
  lastActivity: string,
): { readonly _tag: "Ok"; readonly entry: BatchPr } | { readonly _tag: "BadDate"; readonly failure: BuildFailure } => {
  const verdicts = mapVerdicts(harvested)
  if (verdicts._tag === "BadDate") {
    return verdicts
  }
  const threads = mapThreads(harvested.threads)
  if (threads._tag === "BadDate") {
    return threads
  }
  const mine = mapMyComments(harvested)
  if (mine._tag === "BadDate") {
    return mine
  }
  return okEntry(harvested, lastActivity, verdicts.entries, threads.entries, mine.entries, briefs, posted)
}

/** The successful §6b object. */
const okEntry = (
  harvested: HarvestedPr,
  lastActivity: string,
  verdicts: BatchPr["verdicts"],
  threads: BatchPr["threads"],
  myComments: BatchPr["myComments"],
  briefs: readonly BriefSection[],
  posted: readonly PostedComment[],
): { readonly _tag: "Ok"; readonly entry: BatchPr } => ({
  _tag: "Ok",
  entry: {
    pr: harvested.number,
    title: harvested.title,
    lastActivity,
    verdicts,
    threads,
    myComments,
    briefs: briefs.map(cutBrief),
    posted: posted.map(cutPosted),
  },
})

/** A failed date, named so the log can say which field broke. */
const bad = (
  field: string,
  value: string,
): { readonly _tag: "BadDate"; readonly failure: BuildFailure } => ({
  _tag: "BadDate",
  failure: { field, value },
})

/** Verdicts are reviews authored by `me`, in file order. */
const mapVerdicts = (
  harvested: HarvestedPr,
): { readonly _tag: "Ok"; readonly entries: BatchPr["verdicts"] } | { readonly _tag: "BadDate"; readonly failure: BuildFailure } => {
  const entries: BatchPr["verdicts"][number][] = []
  for (const review of harvested.reviews) {
    if (review.author !== ME) {
      continue
    }
    const date = normalizeUtcDate(review.submittedAt)
    if (date === undefined) {
      return bad("review.submittedAt", review.submittedAt)
    }
    entries.push({ date, state: review.state, body: cutBody(review.body) })
  }
  return { _tag: "Ok", entries }
}

/** Every harvested thread is included. Outdated wins when both flags are set. */
const mapThreads = (
  threads: readonly HarvestedThread[],
): { readonly _tag: "Ok"; readonly entries: BatchPr["threads"] } | { readonly _tag: "BadDate"; readonly failure: BuildFailure } => {
  const entries: BatchPr["threads"][number][] = []
  for (const thread of threads) {
    const comments = mapComments(thread.comments)
    if (comments._tag === "BadDate") {
      return comments
    }
    entries.push({
      path: thread.path,
      line: storedLine(thread.line),
      status: threadStatus(thread),
      comments: comments.entries,
    })
  }
  return { _tag: "Ok", entries }
}

/** Comments keep the harvester's pseudonym and their original order. */
const mapComments = (
  comments: HarvestedThread["comments"],
): { readonly _tag: "Ok"; readonly entries: BatchPr["threads"][number]["comments"] } | { readonly _tag: "BadDate"; readonly failure: BuildFailure } => {
  const entries: BatchPr["threads"][number]["comments"][number][] = []
  for (const comment of comments) {
    const date = normalizeUtcDate(comment.createdAt)
    if (date === undefined) {
      return bad("comment.createdAt", comment.createdAt)
    }
    entries.push({ who: comment.who, date, body: cutBody(comment.body) })
  }
  return { _tag: "Ok", entries }
}

/** Issue comments by `me` become myComments. Other authors stay out. */
const mapMyComments = (
  harvested: HarvestedPr,
): { readonly _tag: "Ok"; readonly entries: BatchPr["myComments"] } | { readonly _tag: "BadDate"; readonly failure: BuildFailure } => {
  const entries: BatchPr["myComments"][number][] = []
  for (const comment of harvested.issueComments) {
    if (comment.who !== ME) {
      continue
    }
    const date = normalizeUtcDate(comment.createdAt)
    if (date === undefined) {
      return bad("issueComment.createdAt", comment.createdAt)
    }
    entries.push({ date, body: cutBody(comment.body) })
  }
  return { _tag: "Ok", entries }
}

/** Outdated wins over resolved. A thread that is neither is open. */
const threadStatus = (thread: HarvestedThread): BatchPr["threads"][number]["status"] => {
  if (thread.isOutdated) {
    return "outdated"
  }
  return thread.isResolved ? "resolved" : "open"
}

/** Cuts brief point text the same way as comment bodies. */
const cutBrief = (section: BriefSection): BriefSection => ({
  date: section.date,
  points: section.points.map((point) => ({ tag: point.tag, text: cutBody(point.text) })),
})

/** Cuts a posted comment the same way as comment bodies. */
const cutPosted = (comment: PostedComment): PostedComment => ({
  date: comment.date,
  origin: comment.origin,
  path: comment.path,
  line: comment.line,
  text: cutBody(comment.text),
})
