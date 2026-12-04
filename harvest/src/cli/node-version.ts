/** Minimum Node the Effect 4 platform bundle runs on. */
const MIN_MAJOR = 22
const MIN_MINOR = 19

/**
 * True when `version` is Node 22.19 or newer. A missing minor is rejected.
 */
export function nodeVersionSupported(version: string): boolean {
  const [majorText, minorText] = version.split(".")
  const major = Number(majorText)
  const minor = Number(minorText)
  if (!Number.isInteger(major) || !Number.isInteger(minor)) return false
  if (major > MIN_MAJOR) return true
  if (major < MIN_MAJOR) return false
  return minor >= MIN_MINOR
}
