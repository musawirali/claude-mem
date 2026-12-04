import type { CiState, CommitRecord } from "../domain/pull-request-record.ts"

/** One commit node from the initial query, already loosely typed at the boundary. */
export interface CommitNode {
  readonly commit: {
    readonly oid: string
    readonly messageHeadline?: string | null | undefined
    readonly committedDate?: string | null | undefined
    readonly statusCheckRollup?: unknown | undefined
  }
}

/**
 * Maps a rollup state onto the four values the contract prints. Anything else is pending or none.
 */
function ciState(value: string | null): CiState {
  if (value === "SUCCESS") return "SUCCESS"
  if (value === "FAILURE" || value === "ERROR") return "FAILURE"
  if (value === "PENDING" || value === "EXPECTED") return "PENDING"
  return "NONE"
}

/**
 * True when a check or status context failed.
 */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * Names of failing checks on one rollup. Unknown shapes contribute nothing.
 */
function failingNames(rollup: unknown): readonly string[] {
  if (!isRecord(rollup) || !isRecord(rollup["contexts"])) return []
  const nodes = rollup["contexts"]["nodes"]
  if (!Array.isArray(nodes)) return []
  const names: string[] = []
  for (const node of nodes) {
    if (!isRecord(node)) continue
    const conclusion = typeof node["conclusion"] === "string" ? node["conclusion"] : ""
    const state = typeof node["state"] === "string" ? node["state"] : ""
    const failed = conclusion === "FAILURE" || conclusion === "CANCELLED" || conclusion === "TIMED_OUT" || state === "FAILURE" || state === "ERROR"
    const name = typeof node["name"] === "string" ? node["name"] : typeof node["context"] === "string" ? node["context"] : ""
    if (failed && name.length > 0) names.push(name)
  }
  return names
}

/**
 * Reads the rollup state. A missing rollup is `NONE`.
 */
function rollupState(rollup: unknown): CiState {
  if (!isRecord(rollup) || typeof rollup["state"] !== "string") return "NONE"
  return ciState(rollup["state"])
}

/**
 * Copies commits and takes CI from the last one, which is the head when GitHub returns `commits(last:)`.
 */
export function interpretCommits(nodes: readonly CommitNode[]): {
  readonly commits: readonly CommitRecord[]
  readonly ciState: CiState
  readonly ciFailing: readonly string[]
} {
  const commits = nodes.map((node) => ({
    oid: node.commit.oid,
    message: node.commit.messageHeadline ?? "",
    date: node.commit.committedDate ?? "",
  }))
  const last = nodes[nodes.length - 1]
  if (last === undefined) return { commits, ciState: "NONE", ciFailing: [] }
  return { commits, ciState: rollupState(last.commit.statusCheckRollup), ciFailing: failingNames(last.commit.statusCheckRollup) }
}
