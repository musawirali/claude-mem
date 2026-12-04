import { flatKey, repoKey } from "../identity/index.ts"

/**
 * Vault-relative path of a PR note. The flat key keeps the file unique across the vault.
 */
export function noteRelativePath(owner: string, repo: string, number: number): string {
  const ownerKey = repoKey(owner)
  const name = flatKey(owner, repo)
  return `20-Projects/${ownerKey}/${repoKey(repo)}/reviews/${name}-pr-${number}.md`
}

/**
 * Vault-relative path of the brief the skill writes. The harvester only links it.
 */
export function briefRelativePath(owner: string, repo: string, number: number): string {
  const ownerKey = repoKey(owner)
  const name = flatKey(owner, repo)
  return `20-Projects/${ownerKey}/${repoKey(repo)}/reviews/${name}-pr-${number}-brief.md`
}

/**
 * Vault-relative path of the rendered review lens.
 */
export function lensRelativePath(owner: string, repo: string): string {
  return `20-Projects/${repoKey(owner)}/${repoKey(repo)}/review-lens.md`
}

/**
 * Relative path of `<state>/harvest/<owner>/<repo>-<n>.json`, under `harvest/`.
 */
export function harvestJsonName(owner: string, repo: string, number: number): string {
  return `${repoKey(owner)}/${repoKey(repo)}-${number}.json`
}

/**
 * Relative path of `<state>/briefs/<owner>/<repo>-<n>-<rest>`, under `briefs/`.
 */
export function briefStateName(owner: string, repo: string, number: number, rest: string): string {
  return `${repoKey(owner)}/${repoKey(repo)}-${number}-${rest}`
}
