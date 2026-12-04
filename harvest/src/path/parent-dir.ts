/**
 * The parent directory of a repo-relative path. A top-level file uses `.`.
 */
export function parentDir(file: string): string {
  const slash = file.lastIndexOf("/")
  return slash <= 0 ? "." : file.slice(0, slash)
}
