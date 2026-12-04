import { Effect, Exit, Schema } from "effect"
import { classifyResponse } from "../github/classify-response.ts"
import { splitHttpMessage } from "../github/split-http-message.ts"
import { codeFailure, type CodeError } from "./code-error.ts"

const TreeEntry = Schema.Struct({
  path: Schema.String,
  type: Schema.String,
})

const TreeBody = Schema.Struct({
  sha: Schema.String,
  truncated: Schema.optional(Schema.Boolean),
  tree: Schema.Array(TreeEntry),
})

/** A recursive git tree reduced to blob paths. */
export interface TreeListing {
  readonly sha: string
  readonly paths: readonly string[]
  readonly truncated: boolean
}

/**
 * The tree listing inside a `gh api --include` response, or a code error.
 */
export function listingFromGh(stdout: string): Effect.Effect<TreeListing, CodeError> {
  const split = splitHttpMessage(stdout)
  if (split === null) return Effect.fail(codeFailure("gh response has no headers"))
  const result = classifyResponse(split, "", Date.now())
  if (result._tag !== "Ok") return Effect.fail(codeFailure(result.message))
  const listing = decodeTree(parseJson(result.body))
  if (listing === null) return Effect.fail(codeFailure("git tree response is not valid"))
  if (listing.truncated) return Effect.fail(codeFailure("git tree is truncated"))
  return Effect.succeed(listing)
}

/**
 * JSON.parse at the decode boundary. Invalid JSON is undefined.
 */
function parseJson(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text)
    return value
  } catch {
    return undefined
  }
}

/**
 * Blob paths from a decoded tree. A truncated tree is reported, not completed.
 */
export function decodeTree(body: unknown): TreeListing | null {
  const decoded = Schema.decodeUnknownExit(TreeBody)(body)
  if (Exit.isFailure(decoded)) return null
  return {
    sha: decoded.value.sha,
    truncated: decoded.value.truncated === true,
    paths: decoded.value.tree.filter((entry) => entry.type === "blob").map((entry) => entry.path),
  }
}
