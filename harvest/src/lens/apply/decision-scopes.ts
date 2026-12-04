import { Effect, FileSystem, PlatformError } from "effect"
import { readScopeMap } from "../../code/scope-map.ts"
import { parseProjectKey } from "../../identity/project-key.ts"
import type { RepoLayout } from "../../identity/index.ts"
import { scopesForFiles } from "./scope-files.ts"
import { logEvent } from "../log.ts"
import { parseJson } from "../io/read.ts"
import type { BatchInput } from "../model/batch-input.ts"
import { HarvestedPr } from "../model/harvested-pr.ts"
import { harvestFile } from "../paths.ts"
import { decodeLoose } from "../io/decode.ts"

/** Changed paths and the owner from one harvest file. */
interface HarvestSlice {
  readonly owner: string | undefined
  readonly files: readonly string[]
}

/** Reads a scope map from disk. Tests pass a fixed layout so apply stays free of git. */
export type ScopeMapReader = (
  stateDir: string,
  owner: string,
  repo: string,
) => Effect.Effect<RepoLayout | null, never, FileSystem.FileSystem>

/** The on-disk map. It takes the state directory and does not use the network. */
const readStoredMap: ScopeMapReader = (stateDir, owner, repo) => readScopeMap(stateDir, owner, repo)

/**
 * Scope list for each pull request in the batch. A missing harvest file or scope
 * map contributes no scopes and does not fail apply. The reader only reads a file.
 */
export const loadDecisionScopes = (
  stateDir: string,
  batch: BatchInput,
  readMap: ScopeMapReader = readStoredMap,
) =>
  Effect.gen(function* () {
    const slices = yield* Effect.all(batch.prs.map((pr) => readSlice(stateDir, batch.repo, pr.pr)))
    const layout = yield* layoutFor(stateDir, firstOwner(slices), parseProjectKey(batch.repo)?.repo, readMap)
    const scopes = new Map<number, readonly string[]>()
    for (let index = 0; index < batch.prs.length; index += 1) {
      const pr = batch.prs[index]
      const slice = slices[index]
      if (pr === undefined || slice === undefined) continue
      scopes.set(pr.pr, scopesForFiles(slice.files, layout))
    }
    return scopes
  })

/** The first harvest file that names an owner. */
const firstOwner = (slices: readonly HarvestSlice[]): string | undefined => {
  for (const slice of slices) {
    if (slice.owner !== undefined) return slice.owner
  }
  return undefined
}

/** No scope map. Decisions from this batch stay repo-wide unless a replacement carries scopes. */
const noLayout = (): RepoLayout | null => null

/** The scope map, or null when there is no owner or the map cannot be read. */
const layoutFor = (
  stateDir: string,
  owner: string | undefined,
  repo: string | undefined,
  readMap: ScopeMapReader,
) => {
  if (owner === undefined || repo === undefined || repo.length === 0) return Effect.succeed(noLayout())
  return readMap(stateDir, owner, repo).pipe(
    Effect.matchEffect({
      onFailure: () => logEvent(`scope map unavailable for ${owner}/${repo}`).pipe(Effect.as(null)),
      onSuccess: (layout) => Effect.succeed(layout),
    }),
  )
}

/** An empty harvest slice. */
const emptySlice = (): HarvestSlice => ({ owner: undefined, files: [] })

/** Changed paths for one pull request. Unreadable harvest data contributes none. */
const readSlice = (stateDir: string, repo: string, pr: number) =>
  Effect.gen(function* () {
    const file = harvestFile(stateDir, repo, pr)
    const text = yield* readText(file)
    if (text === null) return emptySlice()
    const json = yield* parsed(text, file, repo, pr)
    if (json === undefined) return emptySlice()
    return yield* decoded(file, json, repo, pr)
  })

/** File text, or null. A failure is logged without ERROR. */
const readText = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    return yield* fs.readFileString(file).pipe(
      Effect.matchEffect({
        onFailure: (error) => unread(file, error),
        onSuccess: (text) => Effect.succeed(text),
      }),
    )
  })

/** Null for a missing file. Any other read failure is logged without ERROR. */
const unread = (file: string, error: PlatformError.PlatformError) => {
  if (error.reason._tag === "NotFound") return Effect.succeed(null)
  return logEvent(`harvest unreadable for scopes ${file}`).pipe(Effect.as(null))
}

/** Parsed JSON, or undefined when the file is not JSON. */
const parsed = (text: string, file: string, repo: string, pr: number) =>
  parseJson(text, file).pipe(
    Effect.matchEffect({
      onFailure: () => logEvent(`harvest unreadable for scopes ${repo}#${pr}`).pipe(Effect.as(undefined)),
      onSuccess: (value) => Effect.succeed(value),
    }),
  )

/** Owner and changed paths, or an empty slice when the harvest file does not decode. */
const decoded = (file: string, json: unknown, repo: string, pr: number) =>
  decodeLoose(HarvestedPr, json, file).pipe(
    Effect.matchEffect({
      onFailure: () => logEvent(`harvest unreadable for scopes ${repo}#${pr}`).pipe(Effect.as(emptySlice())),
      onSuccess: (value) => Effect.succeed(sliceOf(value)),
    }),
  )

/** The owner and changed paths a harvest file contributes. */
const sliceOf = (value: HarvestedPr): HarvestSlice => ({
  owner: value.owner,
  files: value.files === undefined ? [] : value.files.map((entry) => entry.path),
})
