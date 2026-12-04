import { Effect } from "effect"
import type { LensBatchRef, LensEffect, LensPrepareInput, LensPrepareResult } from "../api.ts"
import { todayUtc } from "../dates.ts"
import { invalid } from "../errors.ts"
import { logEvent } from "../log.ts"
import { readNames, readRequired } from "../io/read.ts"
import type { LensDocument } from "../model/lens-document.ts"
import { lensDir } from "../paths.ts"
import { readPending } from "../read-pending.ts"
import { dedupeRefs, parsePrFile, type PrRef } from "../pr-ref.ts"
import { gateAttempts } from "./gate.ts"
import { recoverLeftovers } from "./leftovers.ts"
import { loadLens } from "./load-lenses.ts"
import { loadOne } from "./load-one.ts"
import type { PreparedPr } from "./prepared-pr.ts"
import { writePending } from "./write-pending.ts"
import { writeRepoBatch } from "./write-batches.ts"

/** PRs that passed the hash check, and the lens document each repo was loaded from. */
interface Selection {
  readonly included: readonly PreparedPr[]
  readonly lenses: ReadonlyMap<string, LensDocument>
}

/**
 * Prepares at most one classifier batch per repo.
 * Returns the batch list. The CLI prints it; this effect does not write stdout.
 */
export const lensPrepare = (input: LensPrepareInput): LensEffect<LensPrepareResult> =>
  Effect.gen(function* () {
    yield* requireLimits(input)
    const today = yield* todayUtc
    const requested = yield* readRefs(input.changedFile)
    const pending = yield* readPending(input.stateDir)
    const names = yield* readNames(lensDir(input.stateDir))
    const known = dedupeRefs([...requested, ...pending])
    const recovered = yield* recoverLeftovers(input.stateDir, names, known)
    const selection = yield* selectFresh(input, dedupeRefs([...known, ...recovered]), today)
    const gated = yield* gateAttempts(input, selection.included)
    yield* writePending(input.stateDir, gated.kept.map((item) => item.ref))
    const batches = yield* writeAll(input, selection.lenses, gated.kept, gated.alone, today)
    yield* logEvent(`prepare wrote ${batches.length} batch(es)`)
    return { batches }
  })

/** Rejects a cap that is not a positive integer. Checked before any read. */
const requireLimits = (input: LensPrepareInput): LensEffect<void> =>
  Effect.gen(function* () {
    if (!Number.isInteger(input.batchSize) || input.batchSize < 1) {
      return yield* invalid("batchSize must be a positive integer")
    }
    if (!Number.isInteger(input.batchBytes) || input.batchBytes < 1) {
      return yield* invalid("batchBytes must be a positive integer")
    }
    if (!Number.isInteger(input.dropAfter) || input.dropAfter < 1) {
      return yield* invalid("dropAfter must be a positive integer")
    }
  })

/** Reads the changed file. One bad line fails the run. The sync writes this file fresh. */
const readRefs = (file: string): LensEffect<readonly PrRef[]> =>
  Effect.gen(function* () {
    const text = yield* readRequired(file)
    const parsed = parsePrFile(text)
    if (parsed._tag === "Bad") {
      return yield* invalid(`bad PR line: ${parsed.line}`, file)
    }
    return parsed.refs
  })

/** Loads every ref whose prepared hash is not already in `processed`. */
const selectFresh = (
  input: LensPrepareInput,
  refs: readonly PrRef[],
  today: string,
): LensEffect<Selection> =>
  Effect.gen(function* () {
    const included: PreparedPr[] = []
    const lenses = new Map<string, LensDocument>()
    for (const ref of refs) {
      const prepared = yield* loadFresh(input, ref, today, lenses)
      if (prepared !== undefined) {
        included.push(prepared)
      }
    }
    return { included, lenses }
  })

/** Loads one fresh PR, logging when its prepared hash was already applied. */
const loadFresh = (
  input: LensPrepareInput,
  ref: PrRef,
  today: string,
  lenses: Map<string, LensDocument>,
): LensEffect<PreparedPr | undefined> =>
  Effect.gen(function* () {
    const document = yield* lensFor(input, ref.repo, today, lenses)
    const outcome = yield* loadOne(input, ref, document)
    if (outcome._tag === "HashSkip") {
      yield* logEvent(`skip ${ref.line} unchanged`)
      return undefined
    }
    return outcome.prepared
  })

/** Uses the cached lens for a repo, loading it on first sight. */
const lensFor = (
  input: LensPrepareInput,
  repo: string,
  today: string,
  lenses: Map<string, LensDocument>,
): LensEffect<LensDocument> =>
  Effect.gen(function* () {
    const cached = lenses.get(repo)
    if (cached !== undefined) {
      return cached
    }
    const document = yield* loadLens(input.vaultDir, repo, today)
    lenses.set(repo, document)
    return document
  })

/** Writes one batch per repo, in the order the repo was first requested. */
const writeAll = (
  input: LensPrepareInput,
  lenses: ReadonlyMap<string, LensDocument>,
  kept: readonly PreparedPr[],
  alone: ReadonlySet<string>,
  today: string,
): LensEffect<readonly LensBatchRef[]> =>
  Effect.gen(function* () {
    const batches: LensBatchRef[] = []
    for (const [repo, prepared] of groupPrepared(kept)) {
      const document = lenses.get(repo) ?? (yield* loadLens(input.vaultDir, repo, today))
      const written = yield* writeRepoBatch(input, repo, prepared, document, today, numbersAlone(repo, alone))
      if (written !== undefined) {
        batches.push(written)
      }
    }
    return batches
  })

/** PR numbers in `alone` that belong to `repo`. */
const numbersAlone = (repo: string, alone: ReadonlySet<string>): ReadonlySet<number> => {
  const numbers = new Set<number>()
  const prefix = `${repo}#`
  for (const key of alone) {
    if (!key.startsWith(prefix)) {
      continue
    }
    const pr = Number(key.slice(prefix.length))
    if (Number.isInteger(pr)) {
      numbers.add(pr)
    }
  }
  return numbers
}

/** Groups prepared PRs by repo, preserving first-seen order. */
const groupPrepared = (items: readonly PreparedPr[]): ReadonlyMap<string, readonly PreparedPr[]> => {
  const groups = new Map<string, PreparedPr[]>()
  for (const item of items) {
    const list = groups.get(item.ref.repo) ?? []
    list.push(item)
    groups.set(item.ref.repo, list)
  }
  return groups
}
