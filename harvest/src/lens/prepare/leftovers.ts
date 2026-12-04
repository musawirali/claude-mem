import path from "node:path"
import { Effect, FileSystem } from "effect"
import { isPathInside } from "../../fs/path-inside.ts"
import { isRealDirectory, realOwnerNames } from "../../fs/real-owner.ts"
import { removeInside } from "../../fs/remove-inside.ts"
import { parseProjectKey } from "../../identity/project-key.ts"
import { repoKey } from "../../identity/repo-key.ts"
import type { LensEffect } from "../api.ts"
import { decodeLoose, decodeStrict } from "../io/decode.ts"
import { parseJson, readNames, readOptional } from "../io/read.ts"
import { logError, logEvent } from "../log.ts"
import { BatchInput } from "../model/batch-input.ts"
import { HarvestedPr } from "../model/harvested-pr.ts"
import { harvestFile, isBatchFileName, lensDir } from "../paths.ts"
import { writeError } from "../errors.ts"
import type { PrRef } from "../pr-ref.ts"
import { BATCH_IN_SUFFIX } from "../constants.ts"

/**
 * Reads PR refs from leftover batch inputs under `<state>/lens/<owner>/`, then deletes them.
 * A file that cannot be parsed is logged and skipped. Flat files in `lens/` are ignored.
 */
export const recoverLeftovers = (
  stateDir: string,
  known: readonly PrRef[],
): LensEffect<readonly PrRef[]> =>
  Effect.gen(function* () {
    const dirs = yield* ownerDirs(lensDir(stateDir))
    const refs: PrRef[] = []
    for (const directory of dirs) {
      const names = yield* readNames(directory)
      for (const name of names) {
        if (!name.endsWith(BATCH_IN_SUFFIX)) continue
        const file = path.join(directory, name)
        if (!(yield* staysInside(directory, file))) continue
        const found = yield* refsIn(stateDir, file, known)
        for (const ref of found) refs.push(ref)
      }
      yield* deleteLeftovers(stateDir, directory, names)
    }
    return refs
  })

/** Real owner directories under the lens directory. A symlink is not entered. */
const ownerDirs = (directory: string) =>
  Effect.gen(function* () {
    if (!(yield* isRealDirectory(directory))) return []
    const names = yield* realOwnerNames(directory)
    return names.map((name) => path.join(directory, name))
  })

/**
 * True when `file` is a regular file whose real path stays inside `directory`.
 */
const staysInside = (directory: string, file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const info = yield* fs.lstat(file).pipe(Effect.option)
    if (info._tag !== "Some" || info.value.type !== "File") return false
    const dirReal = yield* fs.realPath(directory).pipe(Effect.option)
    const fileReal = yield* fs.realPath(file).pipe(Effect.option)
    return dirReal._tag === "Some" && fileReal._tag === "Some" && isPathInside(dirReal.value, fileReal.value)
  })

/** Deletes leftover batch files whose real path stays inside the state directory. */
const deleteLeftovers = (stateDir: string, directory: string, names: readonly string[]) =>
  Effect.gen(function* () {
    for (const name of names) {
      if (!isBatchFileName(name)) continue
      const file = path.join(directory, name)
      const removed = yield* removeInside(stateDir, file).pipe(
        Effect.mapError((error) => writeError(error.message, file)),
      )
      if (removed) yield* logEvent(`remove ${file}`)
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
const ownerOf = (stateDir: string, project: string, pr: number, known: readonly PrRef[]) =>
  Effect.gen(function* () {
    const parts = parseProjectKey(project)
    if (parts === null) return undefined
    const match = known.find((ref) => ref.owner === parts.owner && ref.repo === parts.repo && ref.number === pr)
    if (match !== undefined) return match
    const harvested = yield* readHarvest(harvestFile(stateDir, project, pr))
    if (harvested === undefined || harvested.number !== pr) return undefined
    if (repoKey(harvested.owner) !== parts.owner || repoKey(harvested.repo) !== parts.repo) return undefined
    return { owner: parts.owner, repo: parts.repo, number: pr, line: `${parts.owner}/${parts.repo}#${pr}` }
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
