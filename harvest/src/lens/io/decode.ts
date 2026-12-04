import { Effect, Schema } from "effect"
import { invalid } from "../errors.ts"

/** Decode options that reject fields the contract does not list. */
const strict: { readonly onExcessProperty: "error" } = { onExcessProperty: "error" }

/**
 * Decodes unknown JSON with excess properties rejected.
 * The schema's own type inference keeps the result typed without a cast.
 */
export const decodeStrict = <A, I, RD, RE>(
  schema: Schema.Codec<A, I, RD, RE>,
  value: unknown,
  file: string,
) =>
  Schema.decodeUnknownEffect(schema, strict)(value).pipe(
    Effect.mapError((error) => invalid(`${file}: ${error.message}`, file)),
  )

/**
 * Decodes unknown JSON and ignores fields the schema does not name.
 * Used for harvested PR files, which may carry more than the lens reads.
 */
export const decodeLoose = <A, I, RD, RE>(
  schema: Schema.Codec<A, I, RD, RE>,
  value: unknown,
  file: string,
) =>
  Schema.decodeUnknownEffect(schema)(value).pipe(
    Effect.mapError((error) => invalid(`${file}: ${error.message}`, file)),
  )
