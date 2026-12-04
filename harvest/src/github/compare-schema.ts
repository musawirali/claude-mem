import { Schema } from "effect"

/** The file list on a compare response. Other fields are ignored. */
export const CompareFilesSchema = Schema.Struct({
  files: Schema.optional(Schema.Array(Schema.Struct({
    filename: Schema.String,
    additions: Schema.optional(Schema.Int),
    deletions: Schema.optional(Schema.Int),
  }))),
})
