import path from "node:path"

/**
 * True when `candidate` is an absolute path at `cacheRoot` or inside it.
 * `..` and a sibling such as `code-evil` are outside.
 */
export function isInsideCache(cacheRoot: string, candidate: string): boolean {
  if (!path.isAbsolute(candidate) || candidate.includes("\0") || candidate.includes("\n")) return false
  const root = path.resolve(cacheRoot)
  const target = path.resolve(candidate)
  const relative = path.relative(root, target)
  if (relative === "") return true
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}
