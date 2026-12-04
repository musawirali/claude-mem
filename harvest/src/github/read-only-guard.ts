import { HTTP_GET } from "./http-method.ts"

/** A REST call whose `-X` / `--method` is not GET. */
export const REST_METHOD_REFUSED = "REST method is not GET"

/**
 * `-f`, `-F`, `--field`, `--raw-field` or `--input` on a call that is not a GraphQL query.
 * `gh api` turns those into a POST when no method is set.
 */
export const REST_BODY_REFUSED = "REST call carries a request body"

/** A GraphQL query text that contains the word `mutation` or `subscription` anywhere. */
export const GRAPHQL_MUTATION_REFUSED = "graphql mutation is not allowed"

/**
 * Either write word, anywhere in the text, comments and strings included.
 * Nothing is parsed, so nothing can hide one. Our own queries never contain these words.
 */
const GRAPHQL_WRITE_WORD = /\b(?:mutation|subscription)\b/iu

/** `gh api graphql` with no `query` field, so the document cannot be checked. */
export const GRAPHQL_QUERY_MISSING = "graphql call has no query"

const NOT_API_REFUSED = "gh command is not api"
const BUNDLED_FLAG_REFUSED = "bundled short flag"
const UNKNOWN_FLAG_REFUSED = "unknown gh flag"
const ENDPOINT_COUNT_REFUSED = "gh api needs exactly one endpoint"
const AT_FILE_REFUSED = "graphql field file is not allowed"
const GRAPHQL_ENDPOINT = "graphql"
const QUERY_KEY = "query"
const GH_API = "api"

const BOOLEAN_FLAGS = new Set<string>(["--include", "--paginate"])
const METHOD_FLAGS = new Set<string>(["-X", "--method"])
const HEADER_FLAGS = new Set<string>(["-H", "--header"])
const FIELD_FLAGS = new Set<string>(["-f", "-F"])
const BODY_FLAGS = new Set<string>(["--field", "--raw-field", "--input"])

/** Flags and the one endpoint seen while scanning `gh` arguments. */
interface Scan {
  endpoints: string[]
  fields: string[]
  refusal: string | null
}

/**
 * Why a read must not run these arguments, or null when the call stays on the allowlist.
 * `ghPostOnce` is the only caller allowed to skip this check.
 */
export function readOnlyRefusal(args: readonly string[]): string | null {
  if (args[0] !== GH_API) return NOT_API_REFUSED
  const scan = walk(args.slice(1))
  if (scan.refusal !== null) return scan.refusal
  return finish(scan)
}

/**
 * One endpoint, and field flags only on `graphql`.
 */
function finish(scan: Scan): string | null {
  if (scan.endpoints.length !== 1) return ENDPOINT_COUNT_REFUSED
  const endpoint = scan.endpoints[0]
  if (endpoint === undefined) return ENDPOINT_COUNT_REFUSED
  if (endpoint === GRAPHQL_ENDPOINT) return graphqlRefusal(scan.fields)
  if (scan.fields.length > 0) return REST_BODY_REFUSED
  return null
}

/**
 * Reads tokens until an argument is not on the allowlist.
 */
function walk(args: readonly string[]): Scan {
  const scan: Scan = { endpoints: [], fields: [], refusal: null }
  let index = 0
  while (index < args.length && scan.refusal === null) index = readOne(args, index, scan)
  return scan
}

/**
 * One positional endpoint, or one flag. A bundled short flag is refused whole.
 */
function readOne(args: readonly string[], index: number, scan: Scan): number {
  const token = args[index]
  if (token === undefined) return index + 1
  if (token.startsWith("-")) return readFlag(args, index, token, scan)
  scan.endpoints.push(token)
  return index + 1
}

/**
 * Allows only the flags the harvester's own reads use.
 */
function readFlag(args: readonly string[], index: number, token: string, scan: Scan): number {
  if (isBundled(token)) return refuse(scan, index, BUNDLED_FLAG_REFUSED)
  const parts = flagParts(token)
  if (BODY_FLAGS.has(parts.name)) return refuse(scan, index, REST_BODY_REFUSED)
  if (BOOLEAN_FLAGS.has(parts.name)) return readBoolean(index, parts.inline, scan)
  if (METHOD_FLAGS.has(parts.name)) return readMethod(args, index, parts.inline, scan)
  if (HEADER_FLAGS.has(parts.name)) return readHeader(args, index, parts.inline, scan)
  if (FIELD_FLAGS.has(parts.name)) return readField(args, index, parts.inline, scan)
  return refuse(scan, index, UNKNOWN_FLAG_REFUSED)
}

/**
 * `-iXPOST` is more than one short flag in a single token. It is never one of ours.
 */
function isBundled(token: string): boolean {
  return token.startsWith("-") && !token.startsWith("--") && token.length > 2
}

/**
 * `--flag=value` keeps the value on the same token. Short flags do not.
 */
function flagParts(token: string): { readonly name: string; readonly inline: string | undefined } {
  if (!token.startsWith("--")) return { name: token, inline: undefined }
  const eq = token.indexOf("=")
  if (eq === -1) return { name: token, inline: undefined }
  return { name: token.slice(0, eq), inline: token.slice(eq + 1) }
}

/**
 * Records a refusal and stops the scan on the next loop.
 */
function refuse(scan: Scan, index: number, reason: string): number {
  scan.refusal = reason
  return index + 1
}

/**
 * `--include` and `--paginate` take no value.
 */
function readBoolean(index: number, inline: string | undefined, scan: Scan): number {
  if (inline !== undefined) scan.refusal = UNKNOWN_FLAG_REFUSED
  return index + 1
}

/**
 * `-X` / `--method` is allowed only when the value is GET.
 */
function readMethod(args: readonly string[], index: number, inline: string | undefined, scan: Scan): number {
  const taken = takeValue(args, index, inline)
  if (taken.value === null || taken.value.toUpperCase() !== HTTP_GET) scan.refusal = REST_METHOD_REFUSED
  return taken.next
}

/**
 * `-H` / `--header` consumes its value and does not change the endpoint count.
 */
function readHeader(args: readonly string[], index: number, inline: string | undefined, scan: Scan): number {
  const taken = takeValue(args, index, inline)
  if (taken.value === null) scan.refusal = UNKNOWN_FLAG_REFUSED
  return taken.next
}

/**
 * `-f` / `-F` are recorded and checked later. They are legal only for GraphQL.
 */
function readField(args: readonly string[], index: number, inline: string | undefined, scan: Scan): number {
  const taken = takeValue(args, index, inline)
  if (taken.value === null) return refuse(scan, index, REST_BODY_REFUSED)
  scan.fields.push(taken.value)
  return taken.next
}

/**
 * The inline value, or the next argument.
 */
function takeValue(
  args: readonly string[],
  index: number,
  inline: string | undefined,
): { readonly value: string | null; readonly next: number } {
  if (inline !== undefined) return { value: inline, next: index + 1 }
  const value = args[index + 1]
  if (value === undefined) return { value: null, next: index + 1 }
  return { value, next: index + 2 }
}

/**
 * Refuses a file include, a missing query, or a write operation anywhere in the document.
 */
function graphqlRefusal(fields: readonly string[]): string | null {
  const queries: string[] = []
  for (const field of fields) {
    if (fieldValue(field).startsWith("@")) return AT_FILE_REFUSED
    const query = queryText(field)
    if (query !== null) queries.push(query)
  }
  if (queries.length === 0) return GRAPHQL_QUERY_MISSING
  for (const query of queries) {
    if (GRAPHQL_WRITE_WORD.test(query)) return GRAPHQL_MUTATION_REFUSED
  }
  return null
}

/**
 * The text after `=`, or the whole field when `gh` was given a bare value.
 */
function fieldValue(field: string): string {
  const eq = field.indexOf("=")
  if (eq < 0) return field
  return field.slice(eq + 1)
}

/**
 * The document of a `query=` field. Other fields are GraphQL variables.
 */
function queryText(field: string): string | null {
  const eq = field.indexOf("=")
  if (eq <= 0) return null
  if (field.slice(0, eq) !== QUERY_KEY) return null
  return field.slice(eq + 1)
}
