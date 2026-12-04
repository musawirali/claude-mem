import { SEARCH_PAGE_SIZE } from "../constants.ts"
import { HTTP_GET } from "./http-method.ts"
import type { PrRef } from "../domain/pr-ref.ts"
import type { GraphqlQuery } from "./load-pull-request.ts"
import { connectionQuery, initialQuery, ISSUE_FIELDS, REVIEW_FIELDS, THREAD_FIELDS, threadCommentsQuery } from "./graphql-query.ts"

/** A GraphQL variable. Null is sent with `gh`'s typed `-F` flag. */
type GraphqlVar = readonly [string, string | number | null]

/**
 * `gh api graphql` arguments for one query.
 */
function graphqlArgs(query: string, variables: readonly GraphqlVar[]): readonly string[] {
  const args = ["api", "graphql", "--include", "-f", `query=${query}`]
  for (const [key, value] of variables) {
    if (typeof value === "number") args.push("-F", `${key}=${value}`)
    else if (value === null) args.push("-F", `${key}=null`)
    else args.push("-f", `${key}=${value}`)
  }
  return args
}

/**
 * Arguments for one search page.
 * The query is in the URL. `-f` would make `gh api` switch to POST, which the read guard rejects.
 */
export function searchArgs(query: string, page: number): readonly string[] {
  const endpoint = `search/issues?q=${encodeURIComponent(query)}&per_page=${SEARCH_PAGE_SIZE}&page=${page}`
  return ["api", "--include", "-X", HTTP_GET, endpoint]
}

/**
 * Arguments for the viewer login.
 */
export function userArgs(): readonly string[] {
  return ["api", "--include", "user"]
}

/**
 * The pull request diff. No `--include`, so stdout is the diff itself.
 */
export function diffArgs(owner: string, repo: string, number: number): readonly string[] {
  return ["api", "-H", "Accept: application/vnd.github.diff", `repos/${owner}/${repo}/pulls/${number}`]
}

/**
 * The diff from one commit to another.
 */
export function compareDiffArgs(owner: string, repo: string, base: string, head: string): readonly string[] {
  return ["api", "-H", "Accept: application/vnd.github.diff", `repos/${owner}/${repo}/compare/${base}...${head}`]
}

/**
 * The compare JSON, including the file list. GET, so no field flags.
 */
export function compareJsonArgs(owner: string, repo: string, base: string, head: string): readonly string[] {
  return ["api", "--include", `repos/${owner}/${repo}/compare/${base}...${head}`]
}

/**
 * Arguments for one pull-request GraphQL query.
 */
export function pullRequestArgs(ref: PrRef, query: GraphqlQuery): readonly string[] {
  if (query.kind === "initial") {
    return graphqlArgs(initialQuery(), [["owner", ref.owner], ["name", ref.repo], ["number", ref.number]])
  }
  if (query.kind === "thread-comments") {
    return graphqlArgs(threadCommentsQuery(), [["id", query.threadId ?? ""], ["cursor", query.cursor]])
  }
  const field = query.kind === "files"
    ? "files"
    : query.kind === "reviews"
      ? "reviews"
      : query.kind === "threads"
        ? "reviewThreads"
        : "comments"
  const inner = query.kind === "files"
    ? "path additions deletions"
    : query.kind === "reviews"
      ? REVIEW_FIELDS
      : query.kind === "threads"
        ? THREAD_FIELDS
        : ISSUE_FIELDS
  return graphqlArgs(connectionQuery(field, inner), [
    ["owner", ref.owner],
    ["name", ref.repo],
    ["number", ref.number],
    ["cursor", query.cursor],
  ])
}
