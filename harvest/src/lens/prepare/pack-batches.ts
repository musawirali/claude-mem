import { prettyJson } from "../canonical-json.ts"
import type { BatchLens } from "../model/batch-input.ts"
import { byActivity } from "./batching.ts"
import type { PreparedPr } from "./prepared-pr.ts"

/**
 * Splits oldest-first PRs into batches. A batch closes when the next PR would pass
 * the count cap or the byte cap, or when the next PR must be alone.
 * One PR that is already over the byte cap is a batch by itself.
 * Prepare writes only the first batch; the rest wait for the next round.
 */
export const packBatches = (
  prepared: readonly PreparedPr[],
  repo: string,
  lens: BatchLens,
  batchSize: number,
  batchBytes: number,
  alone: ReadonlySet<number> = new Set(),
): readonly (readonly PreparedPr[])[] => {
  const groups: PreparedPr[][] = []
  let current: PreparedPr[] = []
  for (const item of [...prepared].sort(byActivity)) {
    current = place(groups, current, item, repo, lens, batchSize, batchBytes, alone)
  }
  if (current.length > 0) {
    groups.push(current)
  }
  return groups
}

/** Adds one PR to the open batch, or closes that batch and starts another. */
const place = (
  groups: PreparedPr[][],
  current: PreparedPr[],
  item: PreparedPr,
  repo: string,
  lens: BatchLens,
  batchSize: number,
  batchBytes: number,
  alone: ReadonlySet<number>,
): PreparedPr[] => {
  if (current.length === 0) {
    return [item]
  }
  if (blocked(current, item, alone) || !fits(current, item, repo, lens, batchSize, batchBytes)) {
    groups.push(current)
    return [item]
  }
  return [...current, item]
}

/** True when this PR, or the open batch, must not share a batch. */
const blocked = (
  current: readonly PreparedPr[],
  item: PreparedPr,
  alone: ReadonlySet<number>,
): boolean => alone.has(item.entry.pr) || current.some((entry) => alone.has(entry.entry.pr))

/** True when adding `item` stays within both caps. */
const fits = (
  current: readonly PreparedPr[],
  item: PreparedPr,
  repo: string,
  lens: BatchLens,
  batchSize: number,
  batchBytes: number,
): boolean => {
  const next = [...current, item]
  return next.length <= batchSize && batchFileBytes(repo, lens, next) <= batchBytes
}

/**
 * UTF-8 size of the batch file this group would become, including the trailing newline.
 */
export const batchFileBytes = (
  repo: string,
  lens: BatchLens,
  group: readonly PreparedPr[],
): number => new TextEncoder().encode(batchFileText(repo, lens, group)).byteLength

/** The pretty JSON prepare writes for one batch. */
const batchFileText = (repo: string, lens: BatchLens, group: readonly PreparedPr[]): string =>
  prettyJson({
    repo,
    lens,
    prs: group.map((item) => item.entry),
  })
