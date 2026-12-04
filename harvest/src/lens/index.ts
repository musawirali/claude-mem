/**
 * Lens engine. `lensPrepare` and `lensApply` are the two effects the harvester CLI calls.
 * They return the JSON the CLI prints. They do not write stdout or exit the process.
 * Failures carry `exitCode` 2 (bad input) or 5 (filesystem). A rejected classifier
 * file leaves the lens unchanged and records the rejection in `attempts.json`.
 */
export { lensPrepare } from "./prepare/prepare.ts"
export { lensApply } from "./apply/apply.ts"
export { decodeLensDocument } from "./decode-document.ts"
export type { LensDocument } from "./model/lens-document.ts"
export { LensInvalidInput, LensWriteError, type LensError } from "./errors.ts"
export type {
  LensApplyInput,
  LensApplyResult,
  LensBatchRef,
  LensPrepareInput,
  LensPrepareResult,
  LensServices,
} from "./api.ts"
