import { GRAPHQL_PAGE_SIZE } from "../constants.ts"

const ACTOR = "author { login __typename }"
const PAGE = "pageInfo { hasNextPage endCursor }"

/**
 * A connection field. `after` is set on follow-up queries that take `$cursor`.
 */
function connection(name: string, inner: string, after: boolean): string {
  const args = after ? `first: ${GRAPHQL_PAGE_SIZE}, after: $cursor` : `first: ${GRAPHQL_PAGE_SIZE}`
  return `${name}(${args}) { ${PAGE} nodes { ${inner} } }`
}

/**
 * The first query for a pull request: metadata and the first page of every connection.
 */
export function initialQuery(): string {
  const review = `${ACTOR} state body submittedAt createdAt url commit { oid }`
  const threadComment = `id ${ACTOR} body createdAt diffHunk url`
  const thread = [
    "id isResolved isOutdated path line originalLine",
    `comments(first: ${GRAPHQL_PAGE_SIZE}) { ${PAGE} nodes { ${threadComment} } }`,
  ].join(" ")
  const issue = `id ${ACTOR} body createdAt url`
  return [
    "query Harvest($owner: String!, $name: String!, $number: Int!) {",
    "repository(owner: $owner, name: $name) {",
    "pullRequest(number: $number) {",
    "title url body isDraft state merged mergedAt additions deletions changedFiles",
    "baseRefName headRefName headRefOid createdAt updatedAt",
    ACTOR,
    "labels(first: 100) { nodes { name } }",
    `commits(last: 100) { nodes { commit { oid messageHeadline committedDate statusCheckRollup { state contexts(first: 100) { nodes { __typename ... on CheckRun { name conclusion } ... on StatusContext { context state } } } } } } }`,
    connection("files", "path additions deletions", false),
    connection("reviews", review, false),
    connection("reviewThreads", thread, false),
    connection("comments", issue, false),
    "} } }",
  ].join(" ")
}

/**
 * A follow-up page for files, reviews, threads, or issue comments.
 */
export function connectionQuery(field: "files" | "reviews" | "reviewThreads" | "comments", inner: string): string {
  return [
    "query Page($owner: String!, $name: String!, $number: Int!, $cursor: String!) {",
    "repository(owner: $owner, name: $name) {",
    "pullRequest(number: $number) {",
    connection(field, inner, true),
    "} } }",
  ].join(" ")
}

/** Review node fields, shared by the first page and follow-ups. */
export const REVIEW_FIELDS = `${ACTOR} state body submittedAt createdAt url commit { oid }`

/** Issue comment fields. */
export const ISSUE_FIELDS = `id ${ACTOR} body createdAt url`

/** Thread fields, including the first page of comments. */
export const THREAD_FIELDS = [
  "id isResolved isOutdated path line originalLine",
  `comments(first: ${GRAPHQL_PAGE_SIZE}) { ${PAGE} nodes { id ${ACTOR} body createdAt diffHunk url } }`,
].join(" ")

/**
 * The next page of comments inside one thread.
 */
export function threadCommentsQuery(): string {
  return [
    "query ThreadComments($id: ID!, $cursor: String!) {",
    "node(id: $id) { ... on PullRequestReviewThread {",
    `comments(first: ${GRAPHQL_PAGE_SIZE}, after: $cursor) { ${PAGE} nodes { id ${ACTOR} body createdAt diffHunk url } }`,
    "} } }",
  ].join(" ")
}
