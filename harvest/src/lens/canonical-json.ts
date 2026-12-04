/**
 * Recursively sorts object keys so a hash does not depend on insertion order.
 * Arrays keep their order: comment order is part of the prepared input.
 * Undefined object values are dropped so an absent field and a missing field hash alike.
 */
export const sortValue = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(sortValue)
  }
  if (value !== null && typeof value === "object") {
    return sortRecord(value)
  }
  return value
}

/**
 * Returns one object with keys sorted lexicographically and values canonicalized.
 */
const sortRecord = (value: object): { readonly [key: string]: unknown } => {
  const sorted: { [key: string]: unknown } = {}
  const entries = Object.entries(value).filter((entry) => entry[1] !== undefined)
  entries.sort((left, right) => compareKeys(left[0], right[0]))
  for (const [key, child] of entries) {
    sorted[key] = sortValue(child)
  }
  return sorted
}

/** Lexicographic key order. Equal keys compare equal. */
const compareKeys = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0

/**
 * Canonical JSON used as the hash input. No insignificant whitespace.
 */
export const canonicalJson = (value: unknown): string => JSON.stringify(sortValue(value))

/**
 * Pretty JSON with a trailing newline, for files a person or the classifier reads.
 * Callers build objects in the key order they want on disk.
 */
export const prettyJson = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`
