import { Schema } from "effect"
import { NEW_KEY_MAX_CHARS, SAFE_PROJECT_PATTERN, SAFE_REPO_PATTERN, STATEMENT_MAX_CHARS } from "../constants.ts"
import { utcMidnight } from "../dates.ts"

/** A string that contains no CR or LF. Statements and keys are one line. */
const singleLine = Schema.makeFilter((input: string) => (
  input.includes("\n") || input.includes("\r") ? "must be one line" : undefined
))

/**
 * `YYYY-MM-DD` that is a real calendar day.
 * `2026-02-31` matches the shape and is still rejected.
 */
export const IsoDate = Schema.String
  .check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u))
  .check(Schema.makeFilter((input: string) => (
    utcMidnight(input) === undefined ? "not a calendar date" : undefined
  )))

/** A repo name that is one safe path segment. Harvested JSON keeps GitHub's casing. */
export const SafeRepo = Schema.String.check(Schema.isPattern(SAFE_REPO_PATTERN))

/** A lowercase `<owner>/<repo>` project key stored in lens, batch, and classifier files. */
export const SafeProject = Schema.String.check(Schema.isPattern(SAFE_PROJECT_PATTERN))

/** A classifier statement: trimmed, non-empty, one line, at most {@link STATEMENT_MAX_CHARS}. */
export const ClassifierStatement = Schema.String
  .check(Schema.isTrimmed())
  .check(Schema.isNonEmpty())
  .check(Schema.isMaxLength(STATEMENT_MAX_CHARS))
  .check(singleLine)

/** A classifier `newKey`: trimmed, non-empty, one line, at most {@link NEW_KEY_MAX_CHARS}. */
export const ClassifierKey = Schema.String
  .check(Schema.isTrimmed())
  .check(Schema.isNonEmpty())
  .check(Schema.isMaxLength(NEW_KEY_MAX_CHARS))
  .check(singleLine)

/** A positive safe integer id used for PR numbers and allocated counters. */
export const PositiveInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))

/** A non-negative integer, used for thread lines. */
export const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

/** A string the classifier must actually write. */
export const NonEmptyString = Schema.String.check(Schema.isNonEmpty())

/** Existing rule id. Allocated ids start at r-1. */
export const RuleId = Schema.String.check(Schema.isPattern(/^r-[1-9]\d*$/u))

/** Existing decision id. */
export const DecisionId = Schema.String.check(Schema.isPattern(/^d-[1-9]\d*$/u))

/** Existing tuning id. */
export const TuningId = Schema.String.check(Schema.isPattern(/^t-[1-9]\d*$/u))

/** How a rule comment ended. */
export const Outcome = Schema.Literals(["held", "conceded", "unknown"])

/** Whether a rule item came from the engineer's own comment or from the brief. */
export const RuleSource = Schema.Literals(["organic", "brief"])

/** Whether a tuning item was said by the engineer or inferred from a miss. */
export const TuningSource = Schema.Literals(["feedback", "inferred"])

/** Tuning kind. A skip or a style line is never inferred. */
export const TuningKind = Schema.Literals(["look-for", "skip", "style"])

/** Thread state shown to the classifier. */
export const ThreadStatus = Schema.Literals(["resolved", "open", "outdated"])

/** Brief point tag. Anything else in the brief file is ignored. */
export const BriefTag = Schema.Literals(["wrong", "unsure", "right", "skim", "feedback"])

/** Where a posted review comment came from. `brief` was drafted, `edited` was changed, `mine` was written by the engineer. */
export const PostOrigin = Schema.Literals(["brief", "edited", "mine"])

/** Computed rule status stored in a batch summary and used when rendering. */
export const RuleStatusName = Schema.Literals(["active", "candidate", "weakened"])

/** Numeric suffix of `r-3`, `d-3`, or `t-3`. Returns 0 when the id is not that shape. */
export const idNumber = (id: string): number => {
  const digits = /^[rdt]-([1-9]\d*)$/u.exec(id)?.[1]
  if (digits === undefined) {
    return 0
  }
  const number = Number(digits)
  return Number.isSafeInteger(number) ? number : 0
}

/** Sorts ids by their numeric suffix, then by the raw id. */
export const compareIds = (left: string, right: string): number =>
  idNumber(left) - idNumber(right) || (left < right ? -1 : left > right ? 1 : 0)
