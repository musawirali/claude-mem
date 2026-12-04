import { decodeStrict } from "./io/decode.ts"
import { LensDocument } from "./model/lens-document.ts"

/**
 * Decodes a review-lens.json value. Read-only: it does not read or write the vault.
 * Excess fields are rejected. The error names the file as `review-lens.json`.
 */
export const decodeLensDocument = (value: unknown) =>
  decodeStrict(LensDocument, value, "review-lens.json")
