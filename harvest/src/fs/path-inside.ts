import path from "node:path"

/**
 * True when `candidate` is `root` or a path inside it.
 * `..` and a sibling such as `state-evil` are outside. Both paths are resolved lexically.
 */
export function isPathInside(root: string, candidate: string): boolean {
  if (!path.isAbsolute(candidate) || candidate.includes("\0") || candidate.includes("\n")) return false
  const base = path.resolve(root)
  const target = path.resolve(candidate)
  const relative = path.relative(base, target)
  if (relative === "") return true
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}
