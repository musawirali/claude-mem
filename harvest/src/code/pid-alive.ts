/**
 * True when `kill -0` succeeds. A missing or dead process is false.
 * `EPERM` means the process exists and this user cannot signal it.
 */
export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return errno(error) === "EPERM"
  }
}

/**
 * The `code` of an exception, or empty when it has none.
 */
function errno(error: unknown): string {
  if (typeof error !== "object" || error === null || !("code" in error)) return ""
  const code = error.code
  return typeof code === "string" ? code : ""
}
