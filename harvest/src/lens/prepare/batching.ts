import { repoKey } from "../../identity/repo-key.ts"
import { BATCH_IN_SUFFIX, BATCH_OUT_SUFFIX } from "../constants.ts"
import type { PreparedPr } from "./prepared-pr.ts"

/** Oldest lastActivity first. Equal dates break ties toward the lower PR number. */
export const byActivity = (left: PreparedPr, right: PreparedPr): number =>
  left.entry.lastActivity.localeCompare(right.entry.lastActivity) || left.entry.pr - right.entry.pr

/**
 * Batch index encoded in `<key>-<k>.in.json` or `.out.json`.
 * The key may contain hyphens, so the index is only the final numeric segment.
 */
export const batchIndex = (name: string, repo: string): number | undefined => {
  const prefix = `${repoKey(repo)}-`
  if (!name.startsWith(prefix)) {
    return undefined
  }
  const digits = batchDigits(name.slice(prefix.length))
  if (digits === undefined || !/^[1-9]\d*$/u.test(digits)) {
    return undefined
  }
  const index = Number(digits)
  return Number.isSafeInteger(index) ? index : undefined
}

/** The numeric segment of `<digits>.in.json` or `<digits>.out.json`, without the suffix. */
const batchDigits = (rest: string): string | undefined => {
  if (rest.endsWith(BATCH_IN_SUFFIX)) {
    return rest.slice(0, -BATCH_IN_SUFFIX.length)
  }
  if (rest.endsWith(BATCH_OUT_SUFFIX)) {
    return rest.slice(0, -BATCH_OUT_SUFFIX.length)
  }
  return undefined
}

