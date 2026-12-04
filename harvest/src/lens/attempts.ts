import { Effect } from "effect"
import { prettyJson } from "./canonical-json.ts"
import { hashPrepared } from "./hash.ts"
import { atomicWrite } from "./io/atomic-write.ts"
import { decodeStrict } from "./io/decode.ts"
import { parseJson, readOptional } from "./io/read.ts"
import { logError } from "./log.ts"
import { AttemptEntry, AttemptsFile, type Attempts } from "./model/attempts.ts"
import type { BatchInput } from "./model/batch-input.ts"
import { attemptsPath } from "./paths.ts"

/** `<owner>/<repo>#n`, the attempts.json key for one pull request. */
export const attemptKey = (project: string, pr: number): string => `${project}#${pr}`

/**
 * Reads attempts.json. A missing file is an empty map.
 * A file that is not JSON, or not the contract shape, is logged once and treated as empty.
 * The next write replaces it.
 */
export const readAttempts = (stateDir: string) =>
  Effect.gen(function* () {
    const file = attemptsPath(stateDir)
    const text = yield* readOptional(file)
    if (text === undefined) {
      return emptyAttempts()
    }
    return yield* decodeAttempts(text, file)
  })

/** Decodes the attempts file, or logs one ERROR and returns an empty map. */
const decodeAttempts = (text: string, file: string) =>
  Effect.matchEffect(parseJson(text, file), {
    onFailure: () => healed(file),
    onSuccess: (value) => Effect.matchEffect(decodeStrict(AttemptsFile, value, file), {
      onFailure: () => healed(file),
      onSuccess: (attempts) => Effect.succeed(attempts),
    }),
  })

/** One ERROR line, then an empty map. The caller writes over the bad file later. */
const healed = (file: string) =>
  logError(`unreadable ${file}`).pipe(Effect.as(emptyAttempts()))

/** Writes the map atomically, with keys sorted so the file is stable. */
export const writeAttempts = (stateDir: string, attempts: Attempts) =>
  atomicWrite(attemptsPath(stateDir), prettyJson(stableAttempts(attempts)))

/**
 * Adds one rejection for every PR in the batch, at that PR's current input hash.
 * A stored hash that differs from the current one starts again at 1.
 */
export const recordRejection = (stateDir: string, batch: BatchInput) =>
  Effect.gen(function* () {
    const current = yield* readAttempts(stateDir)
    yield* writeAttempts(stateDir, bumpAttempts(current, batch))
  })

/**
 * Removes the batch's PRs after a successful apply.
 * A missing file stays missing.
 */
export const clearBatchAttempts = (stateDir: string, batch: BatchInput) =>
  Effect.gen(function* () {
    const text = yield* readOptional(attemptsPath(stateDir))
    if (text === undefined) {
      return
    }
    const current = yield* readAttempts(stateDir)
    yield* writeAttempts(stateDir, clearAttempts(current, batch))
  })

/** An empty attempts map. Named so the object keeps its value type. */
const emptyAttempts = (): Attempts => ({})

/** Copy with keys sorted lexicographically. */
const stableAttempts = (attempts: Attempts): Attempts => {
  const next: { [key: string]: AttemptEntry } = {}
  for (const key of Object.keys(attempts).sort()) {
    const entry = attempts[key]
    if (entry !== undefined) {
      next[key] = entry
    }
  }
  return next
}

/** The map after one rejected classifier file. */
const bumpAttempts = (attempts: Attempts, batch: BatchInput): Attempts => {
  const next: { [key: string]: AttemptEntry } = { ...attempts }
  for (const pr of batch.prs) {
    const key = attemptKey(batch.repo, pr.pr)
    const hash = hashPrepared(pr)
    const previous = next[key]
    const count = previous !== undefined && previous.hash === hash ? previous.count + 1 : 1
    next[key] = { hash, count }
  }
  return next
}

/** The map with this batch's PRs removed. */
const clearAttempts = (attempts: Attempts, batch: BatchInput): Attempts => {
  const next: { [key: string]: AttemptEntry } = { ...attempts }
  for (const pr of batch.prs) {
    delete next[attemptKey(batch.repo, pr.pr)]
  }
  return next
}
