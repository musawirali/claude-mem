import { Effect, Schema } from "effect"
import { GithubApiError } from "../errors/github-api-error.ts"
import { parseUnknownJson } from "../github/parse-unknown-json.ts"

/**
 * Parses a GitHub body and decodes it. `unknown` stops at `JSON.parse`.
 */
export function decodeBody<A>(
  schema: Schema.Codec<A>,
  text: string,
  label: string,
): Effect.Effect<A, GithubApiError> {
  return Effect.gen(function* () {
    const raw = yield* parseUnknownJson(text)
    return yield* Schema.decodeUnknownEffect(schema)(raw).pipe(
      Effect.mapError((error) => new GithubApiError({ message: `${label}: ${error.message}`, status: 0 })),
    )
  })
}
