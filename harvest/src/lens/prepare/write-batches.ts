import { Effect } from "effect"
import { prettyJson } from "../canonical-json.ts"
import { BATCH_INDEX } from "../constants.ts"
import type { LensBatchRef, LensPrepareInput } from "../api.ts"
import { batchInFile, batchOutFile } from "../paths.ts"
import { atomicWrite } from "../io/atomic-write.ts"
import { invalid } from "../errors.ts"
import { summarizeLens } from "./summarize.ts"
import { packBatches } from "./pack-batches.ts"
import type { PreparedPr } from "./prepared-pr.ts"
import type { LensDocument } from "../model/lens-document.ts"

/**
 * Writes `<repo>-1.in.json` for the oldest PRs that fit in one batch.
 * The lens summary is the repo's current review-lens.json, not a snapshot from an earlier batch.
 */
export const writeRepoBatch = (
  input: LensPrepareInput,
  repo: string,
  prepared: readonly PreparedPr[],
  document: LensDocument,
  today: string,
  alone: ReadonlySet<number>,
) =>
  Effect.gen(function* () {
    const summary = summarizeLens(document, today)
    const first = packBatches(prepared, repo, summary, input.batchSize, input.batchBytes, alone)[0]
    if (first === undefined) {
      return undefined
    }
    return yield* writeOne(input, repo, first, summary)
  })

/** Writes `<repo>-1.in.json` and returns its absolute paths. */
const writeOne = (
  input: LensPrepareInput,
  repo: string,
  group: readonly PreparedPr[],
  lens: ReturnType<typeof summarizeLens>,
) =>
  Effect.gen(function* () {
    const inFile = batchInFile(input.stateDir, repo, BATCH_INDEX)
    const outFile = batchOutFile(inFile)
    if (outFile === undefined) {
      return yield* invalid(`could not name the out file for ${inFile}`, inFile)
    }
    yield* atomicWrite(inFile, batchBody(repo, lens, group))
    return batchRef(repo, inFile, outFile)
  })

/** The pretty JSON for one batch, in the key order the byte counter uses. */
const batchBody = (
  repo: string,
  lens: ReturnType<typeof summarizeLens>,
  group: readonly PreparedPr[],
): string => prettyJson({
  repo,
  lens,
  prs: group.map((prepared) => prepared.entry),
})

/** The paths the review sync prints. */
const batchRef = (repo: string, inFile: string, outFile: string): LensBatchRef => ({
  repo,
  in: inFile,
  out: outFile,
})
