import type { PrRef } from "../domain/pr-ref.ts"

const BARE_PR = /^[1-9][0-9]*$/u

/** A pull-request number with no owner. `context` resolves the project from the current directory. */
export interface BarePull {
  readonly _tag: "bare"
  readonly number: number
}

/**
 * A bare positive integer, or null. Leading zeros are not a number.
 */
export function barePull(value: string): BarePull | null {
  if (!BARE_PR.test(value)) return null
  const number = Number(value)
  if (!Number.isSafeInteger(number)) return null
  return { _tag: "bare", number }
}

/**
 * True when `context --pr` was a bare number rather than `owner/repo#n`.
 */
export function isBarePull(value: PrRef | BarePull): value is BarePull {
  return "_tag" in value && value._tag === "bare"
}
