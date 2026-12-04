import { Effect, Schema } from "effect"
import { FIRST_ALLOCATED_ID, LENS_VERSION } from "../constants.ts"
import {
  DecisionId,
  IsoDate,
  NonEmptyString,
  Outcome,
  PositiveInt,
  RuleId,
  RuleSource,
  SafeProject,
  TuningId,
  TuningKind,
  TuningSource,
} from "./ids.ts"

/** One PR's contribution to a rule. */
export const Evidence = Schema.Struct({
  pr: PositiveInt,
  date: IsoDate,
  outcome: Outcome,
  source: RuleSource,
})

/** A learned rule. */
export const Rule = Schema.Struct({
  id: RuleId,
  statement: NonEmptyString,
  evidence: Schema.Array(Evidence),
})

/** Scopes on a decision written before scopes existed. */
const EMPTY_DECISION_SCOPES: readonly string[] = []

/** A standing decision about this repo. Missing `scopes` decodes as repo-wide. */
export const Decision = Schema.Struct({
  id: DecisionId,
  statement: NonEmptyString,
  date: IsoDate,
  pr: PositiveInt,
  scopes: Schema.Array(Schema.String).pipe(
    Schema.withDecodingDefaultType(Effect.succeed(EMPTY_DECISION_SCOPES)),
  ),
})

/** One PR's contribution to a tuning line. */
export const TuningEvidence = Schema.Struct({
  pr: PositiveInt,
  date: IsoDate,
  source: TuningSource,
})

/** A look-for, skip, or style line. */
export const Tuning = Schema.Struct({
  id: TuningId,
  kind: TuningKind,
  statement: NonEmptyString,
  evidence: Schema.Array(TuningEvidence),
})

/** Counters for the next id to allocate. The number itself has not been used yet. */
export const NextIds = Schema.Struct({
  rule: PositiveInt,
  decision: PositiveInt,
  tuning: PositiveInt,
})

/** `review-lens.json`. */
export const LensDocument = Schema.Struct({
  version: Schema.Literals([LENS_VERSION]),
  repo: SafeProject,
  updatedAt: IsoDate,
  rules: Schema.Array(Rule),
  decisions: Schema.Array(Decision),
  tuning: Schema.Array(Tuning),
  processed: Schema.Record(Schema.String, NonEmptyString),
  nextIds: NextIds,
})

/** Decoded lens document. */
export type LensDocument = typeof LensDocument.Type

/** Decoded rule. */
export type Rule = typeof Rule.Type

/** Decoded evidence entry. */
export type Evidence = typeof Evidence.Type

/** Decoded decision. */
export type Decision = typeof Decision.Type

/** Decoded tuning line. */
export type Tuning = typeof Tuning.Type

/** Decoded tuning evidence. */
export type TuningEvidence = typeof TuningEvidence.Type

/** Decoded id counters. */
export type NextIds = typeof NextIds.Type

/**
 * A lens with nothing learned yet. `nextIds` starts at 1 so the first id is r-1.
 */
export const emptyLens = (repo: string, today: string): LensDocument => ({
  version: LENS_VERSION,
  repo,
  updatedAt: today,
  rules: [],
  decisions: [],
  tuning: [],
  processed: {},
  nextIds: { rule: FIRST_ALLOCATED_ID, decision: FIRST_ALLOCATED_ID, tuning: FIRST_ALLOCATED_ID },
})
