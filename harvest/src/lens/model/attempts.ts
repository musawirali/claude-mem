import { Schema } from "effect"

/** How many times one PR's classifier reply was rejected at one input hash. */
export const AttemptEntry = Schema.Struct({
  hash: Schema.String.check(Schema.isNonEmpty()),
  count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})

/** `<state>/lens/attempts.json`. Keys are `<owner>/<repo>#n`. */
export const AttemptsFile = Schema.Record(Schema.String, AttemptEntry)

/** One PR's rejection count. */
export type AttemptEntry = typeof AttemptEntry.Type

/** The decoded attempts file. */
export type Attempts = typeof AttemptsFile.Type
