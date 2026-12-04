import { Schema } from "effect"

/** One page of `GET /search/issues`. */
export const SearchResponseSchema = Schema.Struct({
  total_count: Schema.Int,
  incomplete_results: Schema.optional(Schema.Boolean),
  items: Schema.Array(Schema.Struct({
    number: Schema.Int,
    repository_url: Schema.String,
  })),
})
