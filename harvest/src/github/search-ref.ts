import type { PrRef } from "../domain/pr-ref.ts"

const REPO_URL = /\/repos\/([^/]+)\/([^/]+)\/?$/
const SAFE_NAME = /^[A-Za-z0-9._-]+$/

/**
 * Reads `owner/repo` from a search item's `repository_url`. Unsafe names are dropped.
 */
export function prRefFromRepositoryUrl(url: string, number: number): PrRef | null {
  const match = REPO_URL.exec(url)
  const owner = match?.[1]
  const repo = match?.[2]
  if (owner === undefined || repo === undefined) return null
  if (!SAFE_NAME.test(owner) || !SAFE_NAME.test(repo)) return null
  if (!Number.isSafeInteger(number) || number <= 0) return null
  return { owner, repo, number }
}
