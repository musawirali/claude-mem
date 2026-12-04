import { Effect } from "effect"
import { utcMidnight } from "../dates.ts"
import { invalid } from "../errors.ts"
import { hashPrepared } from "../hash.ts"
import { logError } from "../log.ts"
import { sameProject } from "../../identity/project-key.ts"
import { briefFile, harvestFile } from "../paths.ts"
import { parseBrief } from "../brief/parse-brief.ts"
import { parsePosted } from "../brief/parse-posted.ts"
import { buildPrEntry } from "./build-pr-entry.ts"
import type { PreparedPr } from "./prepared-pr.ts"
import { decodeLoose } from "../io/decode.ts"
import { readJson, readOptional } from "../io/read.ts"
import type { BriefSection, PostedComment } from "../model/batch-input.ts"
import { HarvestedPr } from "../model/harvested-pr.ts"
import type { LensDocument } from "../model/lens-document.ts"
import type { PrRef } from "../pr-ref.ts"
import { projectOf } from "../pr-ref.ts"
import type { LensPrepareInput } from "../api.ts"

/** Brief sections and posted comments read from one brief file. */
interface BriefFile {
  readonly briefs: readonly BriefSection[]
  readonly posted: readonly PostedComment[]
}

/** A PR kept for a batch, or one whose hash is already in `processed`. */
export type LoadOutcome =
  | { readonly _tag: "Include"; readonly prepared: PreparedPr }
  | { readonly _tag: "HashSkip" }

/** A hash-skip outcome. The annotation keeps the tag literal. */
const hashSkip = (): LoadOutcome => ({ _tag: "HashSkip" })

/** An include outcome. */
const include = (prepared: PreparedPr): LoadOutcome => ({ _tag: "Include", prepared })

/**
 * Loads one changed PR. A missing harvest file, a repo mismatch, or a bad date is exit 2.
 * A missing brief is an empty brief list and an empty posted list.
 */
export const loadOne = (input: LensPrepareInput, ref: PrRef, document: LensDocument) =>
  Effect.gen(function* () {
    const harvested = yield* readHarvest(input, ref)
    const brief = yield* readBriefs(input.vaultDir, ref)
    const built = buildPrEntry(harvested, brief.briefs, brief.posted)
    if (built._tag === "BadDate") {
      return yield* invalid(`bad date ${built.failure.field} (${built.failure.value})`, harvestFile(input.stateDir, projectOf(ref), ref.number))
    }
    const hash = hashPrepared(built.entry)
    if (document.processed[String(ref.number)] === hash) {
      return hashSkip()
    }
    return include({ ref, entry: built.entry, hash })
  })

/** Reads the harvested JSON and checks it is the PR the changed line named. */
const readHarvest = (input: LensPrepareInput, ref: PrRef) =>
  Effect.gen(function* () {
    const file = harvestFile(input.stateDir, projectOf(ref), ref.number)
    const raw = yield* readJson(file)
    const harvested = yield* decodeLoose(HarvestedPr, raw, file)
    if (!sameProject(harvested.owner, harvested.repo, ref.owner, ref.repo) || harvested.number !== ref.number) {
      return yield* invalid(`harvest file does not match ${ref.line}`, file)
    }
    return harvested
  })

/** Reads the brief file. A missing file contributes nothing. A bad post line is logged. */
const readBriefs = (vaultDir: string, ref: PrRef) =>
  Effect.gen(function* () {
    const file = briefFile(vaultDir, projectOf(ref), ref.number)
    const text = yield* readOptional(file)
    if (text === undefined) {
      return emptyBrief()
    }
    return yield* briefFrom(text, file)
  })

/** Brief sections and posted comments. Headings that are not real calendar dates are dropped. */
const briefFrom = (text: string, file: string) =>
  Effect.gen(function* () {
    const parsed = parsePosted(text)
    yield* logSkipped(file, parsed.skipped)
    return {
      briefs: parseBrief(text).filter((section) => utcMidnight(section.date) !== undefined),
      posted: parsed.comments.filter((comment) => utcMidnight(comment.date) !== undefined),
    }
  })

/** Logs each malformed post line. The PR is still prepared. */
const logSkipped = (file: string, lines: readonly string[]) =>
  Effect.gen(function* () {
    for (const line of lines) {
      yield* logError(`bad post line in ${file}: ${line}`)
    }
  })

/** No brief file. */
const emptyBrief = (): BriefFile => ({ briefs: [], posted: [] })
