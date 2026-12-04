import path from "node:path"
import { Effect } from "effect"
import type { LensEffect } from "../api.ts"
import { decodeLoose, decodeStrict } from "../io/decode.ts"
import { parseJson, readOptional } from "../io/read.ts"
import { removeIfPresent } from "../io/atomic-write.ts"
import { logError } from "../log.ts"
import { BatchInput } from "../model/batch-input.ts"
import { HarvestedPr } from "../model/harvested-pr.ts"
import { harvestFile, isBatchFileName, lensDir } from "../paths.ts"
import type { PrRef } from "../pr-ref.ts"
import { BATCH_IN_SUFFIX } from "../constants.ts"

/**
 * Reads PR refs from leftover batch inputs, then deletes every leftover in and out file.
 * A file that cannot be parsed is logged and skipped. It does not fail prepare.
 */
export const recoverLeftovers = (
  stateDir: string,
  names: readonly string[],
  known: readonly PrRef[],
): LensEffect<readonly PrRef[]> =>
  Effect.gen(function* () {
    const refs = yield* leftoverRefs(stateDir, names, known)
    yield* deleteLeftovers(lensDir(stateDir), names)
    return refs
  })

/** PR refs from each `.in.json` that decodes. Unreadable files contribute nothing. */
const leftoverRefs = (
  stateDir: string,
  names: readonly string[],
  known: readonly PrRef[],
) =>
  Effect.gen(function* () {
    const found: PrRef[] = []
    for (const name of names) {
      if (!name.endsWith(BATCH_IN_SUFFIX)) {
        continue
      }
      const refs = yield* refsIn(stateDir, path.join(lensDir(stateDir), name), known)
      for (const ref of refs) {
        found.push(ref)
      }
    }
    return found
  })

/** Deletes every leftover batch file. Pending and attempts stay. */
const deleteLeftovers = (directory: string, names: readonly string[]) =>
  Effect.gen(function* () {
    for (const name of names) {
      if (isBatchFileName(name)) {
        yield* removeIfPresent(path.join(directory, name))
      }
    }
  })

/** Refs in one leftover file. Parse failures are logged and become an empty list. */
const refsIn = (stateDir: string, file: string, known: readonly PrRef[]) =>
  Effect.gen(function* () {
    const batch = yield* readBatch(file)
    if (batch === undefined) {
      yield* logError(`unreadable leftover ${file}`)
      return noRefs()
    }
    return yield* ownersOf(stateDir, batch, known)
  })

/** Decodes a leftover batch. Undefined means the file is not usable. */
const readBatch = (file: string) =>
  Effect.gen(function* () {
    const text = yield* readOptional(file)
    if (text === undefined) {
      return undefined
    }
    const json = yield* Effect.match(parseJson(text, file), {
      onFailure: () => undefined,
      onSuccess: (value) => value,
    })
    if (json === undefined) {
      return undefined
    }
    return yield* Effect.match(decodeStrict(BatchInput, json, file), {
      onFailure: () => undefined,
      onSuccess: (batch) => batch,
    })
  })

/** Resolves an owner for each PR. A PR with no owner is logged and skipped. */
const ownersOf = (stateDir: string, batch: BatchInput, known: readonly PrRef[]) =>
  Effect.gen(function* () {
    const refs: PrRef[] = []
    for (const pr of batch.prs) {
      const ref = yield* ownerOf(stateDir, batch.repo, pr.pr, known)
      if (ref === undefined) {
        yield* logError(`leftover ${batch.repo}#${pr.pr} has no harvested owner`)
        continue
      }
      refs.push(ref)
    }
    return refs
  })

/**
 * The owner comes from the changed or pending line when we have one,
 * otherwise from the harvested file. A missing harvest file is undefined, not exit 2.
 */
const ownerOf = (stateDir: string, repo: string, pr: number, known: readonly PrRef[]) =>
  Effect.gen(function* () {
    const match = known.find((ref) => ref.repo === repo && ref.number === pr)
    if (match !== undefined) {
      return match
    }
    const harvested = yield* readHarvest(harvestFile(stateDir, repo, pr))
    if (harvested === undefined || harvested.repo !== repo || harvested.number !== pr) {
      return undefined
    }
    return { owner: harvested.owner, repo, number: pr, line: `${harvested.owner}/${repo}#${pr}` }
  })

/** The harvested PR, or undefined when the file is missing or not the schema. */
const readHarvest = (file: string) =>
  Effect.gen(function* () {
    const text = yield* readOptional(file)
    if (text === undefined) {
      return undefined
    }
    const json = yield* Effect.match(parseJson(text, file), {
      onFailure: () => undefined,
      onSuccess: (value) => value,
    })
    if (json === undefined) {
      return undefined
    }
    return yield* Effect.match(decodeLoose(HarvestedPr, json, file), {
      onFailure: () => undefined,
      onSuccess: (harvested) => harvested,
    })
  })

/** An empty ref list. Named so the empty array keeps its element type. */
const noRefs = (): readonly PrRef[] => []
