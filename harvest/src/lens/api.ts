import { Effect, FileSystem } from "effect"
import type { LensError } from "./errors.ts"

/**
 * What `lens prepare` needs. Paths are already absolute.
 * `batchSize` is `VAULT_LENS_BATCH`. `batchBytes` is `VAULT_LENS_BATCH_BYTES`.
 * `dropAfter` is `VAULT_LENS_DROP_AFTER`.
 */
export interface LensPrepareInput {
  readonly changedFile: string
  readonly vaultDir: string
  readonly stateDir: string
  readonly batchSize: number
  readonly batchBytes: number
  readonly dropAfter: number
}

/** One classifier batch. `in` and `out` are absolute paths. */
export interface LensBatchRef {
  readonly repo: string
  readonly in: string
  readonly out: string
}

/** The JSON `lens prepare` returns. The CLI prints it; the effect does not. */
export interface LensPrepareResult {
  readonly batches: readonly LensBatchRef[]
}

/** What `lens apply` needs. `batchFile` is the `.in.json` path passed to `--batch`. */
export interface LensApplyInput {
  readonly batchFile: string
  readonly vaultDir: string
  readonly stateDir: string
}

/** The JSON `lens apply` returns. Counts are the saved document, not the rendered cap. */
export interface LensApplyResult {
  readonly repo: string
  readonly rules: {
    readonly active: number
    readonly candidates: number
    readonly weakened: number
  }
  readonly decisions: number
  readonly tuning: number
  readonly bytes: number
}

/**
 * Services both effects require in their type.
 * `DateTime.now` reads `Clock`, which has a default, so it is not part of this type.
 * Tests still provide a fixed clock at runtime.
 */
export type LensServices = FileSystem.FileSystem

/** A value that needs the lens services. */
export type LensEffect<A> = Effect.Effect<A, LensError, LensServices>
