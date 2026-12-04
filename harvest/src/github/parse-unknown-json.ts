import { Effect } from "effect"
import { GithubApiError } from "../errors/github-api-error.ts"

/**
 * Parses a GitHub body. The `unknown` annotation is the decode boundary for `JSON.parse`.
 */
export function parseUnknownJson(text: string): Effect.Effect<unknown, GithubApiError> {
  return Effect.try({
    try: () => {
      const parsed: unknown = JSON.parse(text)
      return parsed
    },
    catch: () => new GithubApiError({ message: "GitHub response was not valid JSON", status: 0 }),
  })
}
