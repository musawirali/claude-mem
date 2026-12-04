import { Effect } from "effect"
import { OUT_MAX_BYTES } from "../constants.ts"
import { LensInvalidInput } from "../errors.ts"
import { decodeStrict } from "../io/decode.ts"
import { parseJson, readOptional } from "../io/read.ts"
import { ClassifierOutput } from "../model/classifier-output.ts"

/** A decoded classifier file, or a rejection that must bump attempts and leave the lens. */
export type ClassifierRead =
  | { readonly _tag: "Ok"; readonly output: ClassifierOutput }
  | { readonly _tag: "Rejected"; readonly reason: string }

/**
 * Reads the classifier file. Missing, oversized, invalid JSON, and schema failures
 * are rejections. Other filesystem errors still fail the effect.
 * The size check happens before `JSON.parse`.
 */
export const readClassifier = (file: string) =>
  Effect.gen(function* () {
    const text = yield* readOptional(file)
    if (text === undefined) {
      return rejected("missing out file")
    }
    if (new TextEncoder().encode(text).byteLength > OUT_MAX_BYTES) {
      return rejected(`out file exceeds ${OUT_MAX_BYTES} bytes`)
    }
    const json = yield* Effect.match(parseJson(text, file), {
      onFailure: (error) => error,
      onSuccess: (value) => value,
    })
    if (json instanceof LensInvalidInput) {
      return rejected(json.reason)
    }
    const output = yield* Effect.match(decodeStrict(ClassifierOutput, json, file), {
      onFailure: (error) => error,
      onSuccess: (value) => value,
    })
    if (output instanceof LensInvalidInput) {
      return rejected(output.reason)
    }
    return accepted(output)
  })

/** A rejection that names why the out file cannot be applied. */
const rejected = (reason: string): ClassifierRead => ({ _tag: "Rejected", reason })

/** A decoded classifier file. */
const accepted = (output: ClassifierOutput): ClassifierRead => ({ _tag: "Ok", output })
