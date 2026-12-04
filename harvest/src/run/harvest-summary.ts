/** The JSON object `sync` prints. */
export interface HarvestSummary {
  readonly login: string
  readonly since: string
  readonly scanned: number
  readonly changed: readonly string[]
  readonly unchanged: number
  readonly skipped: number
  readonly retrying: number
}

/**
 * One JSON object, with the contract's key order.
 */
export function summaryJson(summary: HarvestSummary): string {
  return JSON.stringify({
    login: summary.login,
    since: summary.since,
    scanned: summary.scanned,
    changed: summary.changed,
    unchanged: summary.unchanged,
    skipped: summary.skipped,
    retrying: summary.retrying,
  })
}
