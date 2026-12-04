/**
 * UTC timestamp with second precision, matching the note contract.
 */
export function formatHarvestedAt(epochMs: number): string {
  return new Date(epochMs).toISOString().replace(/\.\d{3}Z$/, "Z")
}
