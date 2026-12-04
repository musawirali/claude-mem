import { createHash } from "node:crypto"
import { canonicalJson } from "./canonical-json.ts"

/**
 * Lowercase hex sha256 of a UTF-8 string.
 */
export const sha256 = (text: string): string =>
  createHash("sha256").update(text, "utf8").digest("hex")

/**
 * Hash of one prepared PR entry. Prepare stores it; apply recomputes it from the in file.
 */
export const hashPrepared = (entry: unknown): string => sha256(canonicalJson(entry))
