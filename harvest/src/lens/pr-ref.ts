import { SAFE_REPO_PATTERN } from "./constants.ts"

/** One `owner/repo#n` line from the changed file or pending.txt. */
export interface PrRef {
  readonly owner: string
  readonly repo: string
  readonly number: number
  readonly line: string
}

/**
 * `owner/repo#n`. The repo must be one safe path segment, so `..` cannot leave `20-Projects/`.
 */
const PR_LINE = /^([^/\s]+)\/([A-Za-z0-9._-]+)#([1-9]\d*)$/u

/**
 * Parses one changed-file line. Blank lines are skipped by the caller.
 * Returns undefined when the line is not `owner/repo#n` with a positive PR number.
 */
export const parsePrLine = (raw: string): PrRef | undefined => {
  const match = PR_LINE.exec(raw.trim())
  const owner = match?.[1]
  const repo = match?.[2]
  const digits = match?.[3]
  if (owner === undefined || repo === undefined || digits === undefined) {
    return undefined
  }
  const number = Number(digits)
  if (!Number.isSafeInteger(number) || !SAFE_REPO_PATTERN.test(repo)) {
    return undefined
  }
  return { owner, repo, number, line: `${owner}/${repo}#${number}` }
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
    if (stripped.trim() === "") {
      continue
    }
    const parsed = parsePrLine(stripped)
    if (parsed === undefined) {
      bad.push(stripped)
    } else {
      refs.push(parsed)
    }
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
  if (line !== undefined) {
    return { _tag: "Bad", line }
  }
  return { _tag: "Ok", refs: split.refs }
}

/**
 * Dedupes by `owner/repo#n`, keeping the first occurrence.
 */
export const dedupeRefs = (refs: readonly PrRef[]): readonly PrRef[] => {
  const seen = new Set<string>()
  const out: PrRef[] = []
  for (const ref of refs) {
    if (seen.has(ref.line)) {
      continue
    }
    seen.add(ref.line)
    out.push(ref)
  }
  return out
}

/** Groups refs by repo, preserving first-seen repo order. */
export const groupByRepo = (refs: readonly PrRef[]): ReadonlyMap<string, readonly PrRef[]> => {
  const groups = new Map<string, PrRef[]>()
  for (const ref of refs) {
    const list = groups.get(ref.repo) ?? []
    list.push(ref)
    groups.set(ref.repo, list)
  }
  return groups
}
