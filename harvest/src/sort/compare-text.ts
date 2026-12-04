/**
 * A string ordering that does not subtract, so it stays correct past 2^31.
 */
export function compareText(left: string, right: string): number {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}
