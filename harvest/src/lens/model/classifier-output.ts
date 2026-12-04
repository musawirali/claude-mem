import { Schema } from "effect"
import { MAX_DROPS_PER_MERGE, MAX_ITEMS_PER_PR, MAX_MERGES, MAX_REWORDS } from "../constants.ts"
import {
  ClassifierKey,
  ClassifierStatement,
  DecisionId,
  IsoDate,
  Outcome,
  PositiveInt,
  RuleId,
  RuleSource,
  SafeProject,
  TuningId,
  TuningKind,
  TuningSource,
} from "./ids.ts"

/** A rule item that cites a rule already in the lens. */
const ExistingRuleItem = Schema.Struct({
  type: Schema.Literals(["rule"]),
  ruleId: RuleId,
  outcome: Outcome,
  source: RuleSource,
})

/** A rule item that proposes a new rule. The same newKey across the batch is one rule. */
const NewRuleItem = Schema.Struct({
  type: Schema.Literals(["rule"]),
  newKey: ClassifierKey,
  statement: ClassifierStatement,
  outcome: Outcome,
  source: RuleSource,
})

/** A standing decision. `replaces` deletes the decision it names. */
const DecisionItem = Schema.Struct({
  type: Schema.Literals(["decision"]),
  statement: ClassifierStatement,
  replaces: Schema.optionalKey(DecisionId),
})

/** More evidence for a tuning line that already exists. */
const ExistingTuningItem = Schema.Struct({
  type: Schema.Literals(["tuning"]),
  tuningId: TuningId,
  source: TuningSource,
})

/** A new tuning line. An inferred skip or style is rejected later, not by this shape. */
const NewTuningItem = Schema.Struct({
  type: Schema.Literals(["tuning"]),
  newKey: ClassifierKey,
  kind: TuningKind,
  statement: ClassifierStatement,
  source: TuningSource,
})

/**
 * One classifier item. With excess properties rejected, a rule or tuning item
 * cannot carry both an existing id and new-rule fields.
 */
export const ClassifierItem = Schema.Union([
  ExistingRuleItem,
  NewRuleItem,
  DecisionItem,
  ExistingTuningItem,
  NewTuningItem,
])

/** One PR in the classifier output. `date` is checked against the PR's lastActivity. */
const ClassifierPr = Schema.Struct({
  pr: PositiveInt,
  date: IsoDate,
  items: Schema.Array(ClassifierItem).check(Schema.isMaxLength(MAX_ITEMS_PER_PR)),
})

/** A clearer statement for an existing rule. */
const Reword = Schema.Struct({
  ruleId: RuleId,
  statement: ClassifierStatement,
})

/** Merge duplicate rules. `drop` must name at least one rule. */
const Merge = Schema.Struct({
  keep: RuleId,
  drop: Schema.Array(RuleId).check(Schema.isMinLength(1)).check(Schema.isMaxLength(MAX_DROPS_PER_MERGE)),
  statement: ClassifierStatement,
})

/** `<repo>-<k>.out.json`, decoded exactly. `rewords` and `merges` are required arrays. */
export const ClassifierOutput = Schema.Struct({
  repo: SafeProject,
  prs: Schema.Array(ClassifierPr),
  rewords: Schema.Array(Reword).check(Schema.isMaxLength(MAX_REWORDS)),
  merges: Schema.Array(Merge).check(Schema.isMaxLength(MAX_MERGES)),
})

/** Decoded classifier output. */
export type ClassifierOutput = typeof ClassifierOutput.Type

/** Decoded classifier item. */
export type ClassifierItem = typeof ClassifierItem.Type

/** Decoded merge instruction. */
export type MergeInstruction = typeof Merge.Type

/** Decoded reword instruction. */
export type RewordInstruction = typeof Reword.Type

/** True when the item cites an existing rule. */
export const isExistingRule = (
  item: ClassifierItem,
): item is typeof ExistingRuleItem.Type => item.type === "rule" && "ruleId" in item

/** True when the item proposes a new rule. */
export const isNewRule = (
  item: ClassifierItem,
): item is typeof NewRuleItem.Type => item.type === "rule" && "newKey" in item

/** True when the item is a decision. */
export const isDecision = (
  item: ClassifierItem,
): item is typeof DecisionItem.Type => item.type === "decision"

/** True when the item cites an existing tuning line. */
export const isExistingTuning = (
  item: ClassifierItem,
): item is typeof ExistingTuningItem.Type => item.type === "tuning" && "tuningId" in item

/** True when the item proposes a new tuning line. */
export const isNewTuning = (
  item: ClassifierItem,
): item is typeof NewTuningItem.Type => item.type === "tuning" && "newKey" in item
