/**
 * Repo-relative POSIX path. `""` is the repo root. Null when a segment is
 * empty, `.`, or `..`, so a path cannot leave the checkout.
 */
export function normalizeRepoPath(input: string): string | null {
  const rest = stripDecorations(input.replaceAll("\\", "/").trim())
  if (rest === "." || rest === "") return ""
  const parts = rest.split("/")
  if (parts.some((part) => part === "" || part === "." || part === "..")) return null
  return parts.join("/")
}

/**
 * Drops a leading `./` or `/`, and a trailing `/`, repeating until the path is stable.
 */
function stripDecorations(input: string): string {
  let rest = input
  let previous = ""
  while (rest !== previous) {
    previous = rest
    rest = stripOnce(rest)
  }
  return rest
}

/**
 * Removes one leading `./`, one leading slash, or one trailing slash.
 */
function stripOnce(path: string): string {
  if (path.startsWith("./")) return path.slice(2)
  if (path.startsWith("/")) return path.slice(1)
  if (path.length > 1 && path.endsWith("/")) return path.slice(0, -1)
  return path
}
