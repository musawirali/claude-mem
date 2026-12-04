import { Effect } from "effect"
import { invalid } from "../errors.ts"
import type { LensDocument } from "../model/lens-document.ts"
import { LensDocument as LensDocumentSchema, emptyLens } from "../model/lens-document.ts"
import { decodeStrict } from "../io/decode.ts"
import { readJsonOptional } from "../io/read.ts"
import { lensJsonFile } from "../paths.ts"

/**
 * Loads one repo's lens. A missing file is an empty lens.
 * A file that does not decode, or names a different repo, is exit 2.
 */
export const loadLens = (vaultDir: string, repo: string, today: string) =>
  Effect.gen(function* () {
    const file = lensJsonFile(vaultDir, repo)
    const raw = yield* readJsonOptional(file)
    if (raw === undefined) {
      return emptyLens(repo, today)
    }
    const document = yield* decodeStrict(LensDocumentSchema, raw, file)
    if (document.repo !== repo) {
      return yield* invalid(`lens repo ${document.repo} does not match ${repo}`, file)
    }
    return document
  })

/** The document type loadLens returns. Kept so callers can name it. */
export type LoadedLens = LensDocument
