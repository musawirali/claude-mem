import { repoKeyFromUrl } from "./remote-key.ts"

/** One git remote and the URL `git remote get-url` would print. */
export interface RemoteUrl {
  readonly name: string
  readonly url: string
}

const FALLBACK_REMOTES = ["origin", "upstream"] as const

/**
 * The first remote that yields a project key.
 * `gh-resolved` = `base` wins, sorted by name, then `origin`, then `upstream`.
 */
export function projectKeyFromRemotes(
  remotes: readonly RemoteUrl[],
  ghResolvedBase: readonly string[],
): string | null {
  const urls = new Map<string, string>()
  for (const remote of remotes) urls.set(remote.name, remote.url)
  const bases = ghResolvedBase.filter((name) => urls.has(name)).sort()
  return firstKey(urls, bases) ?? firstKey(urls, FALLBACK_REMOTES)
}

/**
 * The project key of the first named remote whose URL parses, or null.
 */
function firstKey(urls: ReadonlyMap<string, string>, names: readonly string[]): string | null {
  for (const name of names) {
    const url = urls.get(name)
    if (url === undefined) continue
    const key = repoKeyFromUrl(url)
    if (key !== null) return key
  }
  return null
}
