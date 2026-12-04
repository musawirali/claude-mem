import path from "node:path"
import { BODY_CUT_SUFFIX, BODY_MAX_CHARS, DEFAULT_BATCH_BYTES, DEFAULT_DROP_AFTER } from "../../../src/lens/constants.ts"
import { lensApply, lensPrepare } from "../../../src/lens/index.ts"
import type { LensApplyResult, LensPrepareResult } from "../../../src/lens/api.ts"
import { harvestFile } from "../../../src/lens/paths.ts"
import type { Home } from "./home.ts"
import { writeJson, writeText } from "./home.ts"
import { runLens } from "./run.ts"

/** Owner used by every synthetic PR. */
export const OWNER = "example-org"

/** Default repo name. The project key is `example-org/example-repo`. */
export const REPO = "example-repo"

/** Lowercase project key stored in lens, batch, and classifier files. */
export const PROJECT = `${OWNER}/${REPO}`

/** Byte cap used when a test is not exercising the cap. */
export const WIDE_BYTES = DEFAULT_BATCH_BYTES

/**
 * A harvested PR file the lens decoder accepts. Other authors are included so the
 * builder can be shown to ignore them.
 */
export const harvested = (
  repo: string,
  number: number,
  activity: string,
  body = "Check the transaction.",
): {
  readonly owner: string
  readonly repo: string
  readonly number: number
  readonly title: string
  readonly myLastActivity: string
  readonly reviews: readonly { readonly author: string; readonly state: string; readonly submittedAt: string; readonly body: string }[]
  readonly threads: readonly never[]
  readonly issueComments: readonly never[]
} => ({
  owner: OWNER,
  repo,
  number,
  title: `PR ${number}`,
  myLastActivity: activity,
  reviews: [{ author: "me", state: "COMMENTED", submittedAt: `${activity}T12:00:00.000Z`, body }],
  threads: [],
  issueComments: [],
})

/**
 * Writes one harvested JSON file.
 */
export const writeHarvest = (
  home: Home,
  repo: string,
  number: number,
  activity: string,
  body?: string,
): Promise<void> => writeJson(harvestFile(home.state, `${OWNER}/${repo}`, number), harvested(repo, number, activity, body))

/**
 * Writes a changed-file and runs prepare.
 */
export const prepareChanged = (
  home: Home,
  lines: readonly string[],
  batchSize = 40,
  batchBytes = WIDE_BYTES,
  dropAfter = DEFAULT_DROP_AFTER,
): Promise<LensPrepareResult> => {
  const changedFile = path.join(home.root, "changed.txt")
  return writeText(changedFile, `${lines.join("\n")}\n`).then(() =>
    runLens(lensPrepare({
      changedFile,
      vaultDir: home.vault,
      stateDir: home.state,
      batchSize,
      batchBytes,
      dropAfter,
    })),
  )
}

/**
 * A classifier file with empty housekeeping arrays.
 */
export const classifier = (
  repo: string,
  prs: readonly { readonly pr: number; readonly date: string; readonly items: readonly unknown[] }[],
): { readonly repo: string; readonly prs: typeof prs; readonly rewords: readonly never[]; readonly merges: readonly never[] } => ({
  repo,
  prs,
  rewords: [],
  merges: [],
})

/**
 * One organic new rule item.
 */
export const newRule = (
  statement: string,
  outcome: "held" | "conceded" | "unknown" = "held",
  source: "organic" | "brief" = "organic",
  newKey = "n1",
): { readonly type: "rule"; readonly newKey: string; readonly statement: string; readonly outcome: typeof outcome; readonly source: typeof source } => ({
  type: "rule",
  newKey,
  statement,
  outcome,
  source,
})

/**
 * Writes `out` next to a prepared batch and applies it.
 */
export const applyOut = (
  home: Home,
  batch: LensPrepareResult["batches"][number],
  output: unknown,
): Promise<LensApplyResult> =>
  writeText(batch.out, `${JSON.stringify(output, null, 2)}\n`).then(() =>
    runLens(lensApply({ batchFile: batch.in, vaultDir: home.vault, stateDir: home.state })),
  )

/**
 * A body one character past the cut, so the marker and the dropped character are both visible.
 */
export const oversizedBody = (): string => `${"a".repeat(BODY_MAX_CHARS)}Z`

/**
 * The cut form of {@link oversizedBody}.
 */
export const cutOversized = (): string => `${"a".repeat(BODY_MAX_CHARS)}${BODY_CUT_SUFFIX}`
