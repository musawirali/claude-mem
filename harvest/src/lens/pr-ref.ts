import { repoKey } from "../identity/repo-key.ts"

/** One `owner/repo#n` line from the changed file or pending.txt. Both halves are lowercase. */
export interface PrRef {
  readonly owner: string
  readonly repo: string
  readonly number: number
  readonly line: string
}

/**
 * `owner/repo#n`. Both halves are one path segment, so `..` cannot leave `20-Projects/`.
 * Mixed case is accepted and stored lowercase.
 */
const PR_LINE = /^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)#([1-9]\d*)$/u

/**
 * The lowercase project key of a ref that parsePrLine already canonicalized.
 */
export const projectOf = (ref: { readonly owner: string; readonly repo: string }): string =>
  `${ref.owner}/${ref.repo}`

/**
 * Parses one changed-file line. Blank lines are skipped by the caller.
 * Returns undefined when the line is not `owner/repo#n` with a positive PR number.
 */
export const parsePrLine = (raw: string): PrRef | undefined => {
  const match = PR_LINE.exec(raw.trim())
  const owner = match?.[1]
  const repo = match?.[2]
  const digits = match?.[3]
  if (owner === undefined || repo === undefined || digits === undefined) return undefined
  const number = Number(digits)
  const ownerKey = repoKey(owner)
  const repoSegment = repoKey(repo)
  if (!Number.isSafeInteger(number) || ownerKey.length === 0 || repoSegment.length === 0) return undefined
  return { owner: ownerKey, repo: repoSegment, number, line: `${ownerKey}/${repoSegment}#${number}` }
}

/**
 * Splits a PR list into lines that parse and lines that do not. Blank lines are ignored.
 * Pending uses every valid line. The changed file still rejects the first bad one.
 */
export const splitPrLines = (text: string): { readonly refs: readonly PrRef[]; readonly bad: readonly string[] } => {
  const refs: PrRef[] = []
  const bad: string[] = []
  for (const raw of text.split("\n")) {
    const stripped = raw.endsWith("\r") ? raw.slice(0, -1) : raw
    if (stripped.trim() === "") continue
    const parsed = parsePrLine(stripped)
    if (parsed === undefined) bad.push(stripped)
    else refs.push(parsed)
  }
  return { refs, bad }
}

/**
 * Parses a whole file. Blank lines are ignored. The first bad line is an error message.
 */
export const parsePrFile = (
  text: string,
): { readonly _tag: "Ok"; readonly refs: readonly PrRef[] } | { readonly _tag: "Bad"; readonly line: string } => {
  const split = splitPrLines(text)
  const line = split.bad[0]
  if (line !== undefined) return { _tag: "Bad", line }
  return { _tag: "Ok", refs: split.refs }
}

/**
 * Dedupes by lowercase `owner/repo#n`, keeping the first occurrence.
 */
export const dedupeRefs = (refs: readonly PrRef[]): readonly PrRef[] => {
  const seen = new Set<string>()
  const out: PrRef[] = []
  for (const ref of refs) {
    if (seen.has(ref.line)) continue
    seen.add(ref.line)
    out.push(ref)
  }
  return out
}
