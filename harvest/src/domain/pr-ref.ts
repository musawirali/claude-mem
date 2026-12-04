const SAFE_NAME = /^[A-Za-z0-9._-]+$/u

/**
 * An owner or repo segment that can be placed in a path.
 * `.` and `..` match the character class, but both walk out of `20-Projects/`.
 */
export function isSafePrName(name: string): boolean {
  return SAFE_NAME.test(name) && name !== "." && name !== ".."
}

/** A pull request the harvester can fetch. */
export interface PrRef {
  readonly owner: string
  readonly repo: string
  readonly number: number
}

/**
 * Stable key used to dedupe search hits.
 */
export function prRefKey(ref: PrRef): string {
  return `${ref.owner}/${ref.repo}#${ref.number}`
}
