import { parseProjectKey } from "../../identity/project-key.ts"
import { BATCH_IN_SUFFIX, BATCH_OUT_SUFFIX } from "../constants.ts"
import type { PreparedPr } from "./prepared-pr.ts"

/** Oldest lastActivity first. Equal dates break ties toward the lower PR number. */
export const byActivity = (left: PreparedPr, right: PreparedPr): number =>
  left.entry.lastActivity.localeCompare(right.entry.lastActivity) || left.entry.pr - right.entry.pr

/**
 * Batch index encoded in `<repo>-<k>.in.json` or `.out.json`.
 * `project` is `<owner>/<repo>`. The index is only the final numeric segment.
 */
export const batchIndex = (name: string, project: string): number | undefined => {
  const repo = parseProjectKey(project)?.repo
  if (repo === undefined) return undefined
  const prefix = `${repo}-`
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

