import { Data } from "effect"
import { CODE_ERROR_MAX } from "./constants.ts"

/** A code-cache failure. `context` catches it and still exits 0. */
export class CodeError extends Data.TaggedError("CodeError")<{
  readonly message: string
}> {}

/**
 * Collapses git and filesystem text into the one line `codeError` carries.
 */
export function oneLine(text: string): string {
  const flat = text.replaceAll(/\s+/gu, " ").trim()
  if (flat.length === 0) return "code cache failed"
  if (flat.length <= CODE_ERROR_MAX) return flat
  return flat.slice(0, CODE_ERROR_MAX)
}

/**
 * A code-cache failure whose message is already one line.
 */
export function codeFailure(message: string): CodeError {
  return new CodeError({ message: oneLine(message) })
}

/**
 * A filesystem or process failure, reduced to one line.
 */
export function ioFailure(error: { readonly message: string }): CodeError {
  return codeFailure(error.message)
}
