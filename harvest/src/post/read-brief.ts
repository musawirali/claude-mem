import { Effect, FileSystem, Path } from "effect"
import type { PlatformError } from "effect/PlatformError"
import { isSafePrName, type PrRef } from "../domain/pr-ref.ts"
import { BadArgumentsError } from "../errors/bad-arguments-error.ts"
import { VaultWriteError } from "../errors/vault-write-error.ts"
import type { VaultLogger } from "../log/vault-logger.ts"
import { briefRelativePath } from "../vault/note-path.ts"
import { NO_REVIEW_SECTION, PR_REF_UNSAFE } from "./constants.ts"

/**
 * Reads the brief. A missing file is "no review section". A read error exits 5.
 * This does not write the vault.
 */
export function readBrief(
  fs: FileSystem.FileSystem,
  path: Path.Path,
  vaultDir: string,
  pr: PrRef,
  logger: VaultLogger["Service"],
): Effect.Effect<string, BadArgumentsError | VaultWriteError> {
  if (!isSafePrName(pr.owner) || !isSafePrName(pr.repo)) {
    return Effect.fail(new BadArgumentsError({ message: PR_REF_UNSAFE }))
  }
  const file = briefFile(path, vaultDir, pr)
  return Effect.gen(function* () {
    yield* logger.log(`read brief ${file}`)
    const exists = yield* fs.exists(file).pipe(Effect.mapError((error) => ioError(error, file)))
    if (!exists) return yield* new BadArgumentsError({ message: NO_REVIEW_SECTION })
    return yield* fs.readFileString(file).pipe(Effect.mapError((error) => ioError(error, file)))
  })
}

/**
 * Absolute path of `20-Projects/<owner>/<repo>/reviews/<owner>--<repo>-pr-<n>-brief.md`.
 */
function briefFile(path: Path.Path, vaultDir: string, pr: PrRef): string {
  return path.join(vaultDir, ...briefRelativePath(pr.owner, pr.repo, pr.number).split("/"))
}

/**
 * A filesystem failure while reading the brief.
 */
function ioError(error: PlatformError, file: string): VaultWriteError {
  return new VaultWriteError({ message: error.message, path: file })
}
