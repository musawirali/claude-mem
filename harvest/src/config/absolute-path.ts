import { isAbsolute, resolve } from "node:path"
import { expandHome } from "./expand-home.ts"

/**
 * Expands `~` and resolves a relative path against the current working directory.
 */
export function absolutePath(value: string, env: Readonly<Record<string, string | undefined>>): string {
  const expanded = expandHome(value, env)
  return isAbsolute(expanded) ? expanded : resolve(expanded)
}
