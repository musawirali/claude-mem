import { Schema } from "effect"
import { EXIT_INVALID_INPUT, EXIT_WRITE_FAILURE } from "./constants.ts"

/**
 * The classifier output, the changed list, or a state file is not usable.
 * The CLI exits 2. Apply guarantees it has not changed the vault or pending list.
 */
export class LensInvalidInput extends Schema.TaggedError<LensInvalidInput>()(
  "LensInvalidInput",
  {
    reason: Schema.String,
    exitCode: Schema.Literals([EXIT_INVALID_INPUT]),
    path: Schema.optionalKey(Schema.String),
  },
) {}

/**
 * A read or write failed for a reason other than a missing required input.
 * The CLI exits 5.
 */
export class LensWriteError extends Schema.TaggedError<LensWriteError>()(
  "LensWriteError",
  {
    reason: Schema.String,
    exitCode: Schema.Literals([EXIT_WRITE_FAILURE]),
    path: Schema.optionalKey(Schema.String),
  },
) {}

/** Either failure the lens effects can return. */
export type LensError = LensInvalidInput | LensWriteError

/**
 * Builds an invalid-input error. Omits path when the caller has none, so the
 * property stays absent rather than undefined.
 */
export const invalid = (reason: string, path?: string): LensInvalidInput =>
  path === undefined
    ? new LensInvalidInput({ reason, exitCode: EXIT_INVALID_INPUT })
    : new LensInvalidInput({ reason, exitCode: EXIT_INVALID_INPUT, path })

/**
 * Builds a write/IO error. Omits path when the caller has none.
 */
export const writeError = (reason: string, path?: string): LensWriteError =>
  path === undefined
    ? new LensWriteError({ reason, exitCode: EXIT_WRITE_FAILURE })
    : new LensWriteError({ reason, exitCode: EXIT_WRITE_FAILURE, path })

/** One line describing a lens error for the stderr log. */
export const describeLensError = (error: LensError): string =>
  error.path === undefined ? error.reason : `${error.path}: ${error.reason}`
