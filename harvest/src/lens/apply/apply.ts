import path from "node:path"
import { Effect } from "effect"
import type { LensApplyInput, LensApplyResult, LensEffect } from "../api.ts"
import { clearBatchAttempts } from "../attempts.ts"
import { todayUtc } from "../dates.ts"
import { invalid } from "../errors.ts"
import { hashPrepared } from "../hash.ts"
import { logEvent } from "../log.ts"
import { atomicWrite, removeIfPresent } from "../io/atomic-write.ts"
import { decodeStrict } from "../io/decode.ts"
import { readJson, readJsonOptional, readOptional } from "../io/read.ts"
import { BatchInput } from "../model/batch-input.ts"
import type { ClassifierOutput } from "../model/classifier-output.ts"
import { LensDocument as LensDocumentSchema, emptyLens } from "../model/lens-document.ts"
import type { LensDocument } from "../model/lens-document.ts"
import { batchOutFile, lensDir, lensJsonFile, lensMdFile } from "../paths.ts"
import type { PrRef } from "../pr-ref.ts"
import { readPending } from "../read-pending.ts"
import { batchIndex } from "../prepare/batching.ts"
import { writePending } from "../prepare/write-pending.ts"
import { limitDecisions } from "./decision-cap.ts"
import { loadDecisionScopes } from "./decision-scopes.ts"
import { encodeLens } from "./encode-lens.ts"
import { mergeLens } from "./merge.ts"
import { readClassifier } from "./read-output.ts"
import { rejectClassifier } from "./reject.ts"
import { renderLens } from "./render.ts"
import { ruleStatus } from "./status.ts"
import { rejectionReason } from "./validate.ts"

/** The batch paths locateBatch resolved. */
interface Located {
  readonly inFile: string
  readonly outFile: string
}

/** The current lens and the markdown whose My rules section must be kept. */
interface CurrentLens {
  readonly document: LensDocument
  readonly previous: string | undefined
}

/**
 * Validates a classifier output and, only when it is valid, merges it into the lens.
 * A bad out file records an attempt and changes nothing else.
 * Returns the summary JSON. The CLI prints it; this effect does not write stdout.
 */
export const lensApply = (input: LensApplyInput): LensEffect<LensApplyResult> =>
  Effect.gen(function* () {
    const today = yield* todayUtc
    const located = yield* locateBatch(input)
    const batch = yield* decodeInput(located.inFile)
    if (batchIndex(path.basename(located.inFile), batch.repo) === undefined) {
      return yield* invalid(`batch file name does not match repo ${batch.repo}`, located.inFile)
    }
    const read = yield* readClassifier(located.outFile)
    if (read._tag === "Rejected") {
      return yield* rejectClassifier(input.stateDir, batch, read.reason, located.outFile)
    }
    const loaded = yield* loadCurrent(input.vaultDir, batch, today)
    const reason = rejectionReason(loaded.document, batch, read.output)
    if (reason !== undefined) {
      return yield* rejectClassifier(input.stateDir, batch, reason, located.outFile)
    }
    const pending = yield* nextPending(input.stateDir, batch)
    return yield* commit(input, located, batch, read.output, loaded, pending, today)
  })

/** Resolves the in file and the sibling out file, and checks the directory. */
const locateBatch = (input: LensApplyInput): LensEffect<Located> =>
  Effect.gen(function* () {
    const inFile = path.resolve(input.batchFile)
    const outFile = batchOutFile(inFile)
    if (outFile === undefined) {
      return yield* invalid("batch file must end in .in.json", inFile)
    }
    if (path.dirname(inFile) !== lensDir(input.stateDir)) {
      return yield* invalid("batch file is outside the state lens directory", inFile)
    }
    return { inFile, outFile }
  })

/** Decodes the batch input. A bad in file fails before attempts are touched. */
const decodeInput = (inFile: string) =>
  Effect.gen(function* () {
    return yield* decodeStrict(BatchInput, yield* readJson(inFile), inFile)
  })

/** Loads the stored lens and the previous markdown. A missing lens starts empty. */
const loadCurrent = (vaultDir: string, batch: BatchInput, today: string): LensEffect<CurrentLens> =>
  Effect.gen(function* () {
    const jsonFile = lensJsonFile(vaultDir, batch.repo)
    const raw = yield* readJsonOptional(jsonFile)
    const document = raw === undefined
      ? emptyLens(batch.repo, today)
      : yield* decodeStrict(LensDocumentSchema, raw, jsonFile)
    const previous = yield* readOptional(lensMdFile(vaultDir, batch.repo))
    return { document, previous }
  })

/** Writes the lens, then pending and attempts, then deletes the batch files. */
const commit = (
  input: LensApplyInput,
  located: Located,
  batch: BatchInput,
  output: ClassifierOutput,
  loaded: CurrentLens,
  pending: readonly PrRef[],
  today: string,
): LensEffect<LensApplyResult> =>
  Effect.gen(function* () {
    const scopes = yield* loadDecisionScopes(input.stateDir, batch)
    const merged = mergeLens(loaded.document, output, today, hashesOf(batch), scopes)
    const markdown = renderLens(merged, loaded.previous, today)
    yield* atomicWrite(lensJsonFile(input.vaultDir, merged.repo), encodeLens(merged))
    yield* atomicWrite(lensMdFile(input.vaultDir, merged.repo), markdown)
    yield* writePending(input.stateDir, pending)
    yield* clearBatchAttempts(input.stateDir, batch)
    yield* removeIfPresent(located.outFile)
    yield* removeIfPresent(located.inFile)
    yield* logLeftOut(merged.repo, output)
    yield* logEvent(`apply ${merged.repo}`)
    return resultOf(merged, markdown, today)
  })

/** Logs one line per PR whose reply had more than the kept decision items. */
const logLeftOut = (repo: string, output: ClassifierOutput): LensEffect<void> =>
  Effect.gen(function* () {
    for (const pr of output.prs) {
      const leftOut = limitDecisions(pr.items).leftOut
      if (leftOut > 0) {
        yield* logEvent(`left out ${leftOut} decisions for ${repo}#${pr.pr}`)
      }
    }
  })

/** Hashes each prepared PR entry in the batch input. */
const hashesOf = (batch: BatchInput): { readonly [key: string]: string } => {
  const hashes: { [key: string]: string } = {}
  for (const pr of batch.prs) {
    hashes[String(pr.pr)] = hashPrepared(pr)
  }
  return hashes
}

/**
 * Pending lines that remain after this batch's PRs are removed.
 * A bad line is logged and dropped. The commit writes the list without it.
 */
const nextPending = (stateDir: string, batch: BatchInput): LensEffect<readonly PrRef[]> =>
  Effect.gen(function* () {
    const refs = yield* readPending(stateDir)
    const drop = new Set(batch.prs.map((pr) => `${batch.repo}#${pr.pr}`))
    return refs.filter((ref) => !drop.has(`${ref.repo}#${ref.number}`))
  })

/** The contract's summary object, with rules counted from the saved document. */
const resultOf = (document: LensDocument, markdown: string, today: string): LensApplyResult => ({
  repo: document.repo,
  rules: countRules(document, today),
  decisions: document.decisions.length,
  tuning: document.tuning.length,
  bytes: new TextEncoder().encode(markdown).length,
})

/** How many saved rules are active, candidates, or weakened. */
const countRules = (document: LensDocument, today: string): LensApplyResult["rules"] => {
  const counts = { active: 0, candidates: 0, weakened: 0 }
  for (const rule of document.rules) {
    const status = ruleStatus(rule, today)
    if (status === "active") {
      counts.active += 1
    } else if (status === "candidate") {
      counts.candidates += 1
    } else if (status === "weakened") {
      counts.weakened += 1
    }
  }
  return counts
}
