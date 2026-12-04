import { Schema } from "effect"

/** One file from `GET pulls/<n>/files`. `patch` is absent for a binary or an oversized file. */
export const PullFileSchema = Schema.Struct({
  filename: Schema.String,
  patch: Schema.optional(Schema.NullishOr(Schema.String)),
})

/** Decoded changed file. */
export type PullFile = typeof PullFileSchema.Type

/** One page of changed files. */
export const PullFilesSchema = Schema.Array(PullFileSchema)

/** Author login and head SHA from `GET pulls/<n>`. */
export const PullTargetSchema = Schema.Struct({
  user: Schema.NullOr(Schema.Struct({ login: Schema.String })),
  head: Schema.Struct({ sha: Schema.String }),
})

/** Decoded pull request head. */
export type PullTarget = typeof PullTargetSchema.Type
