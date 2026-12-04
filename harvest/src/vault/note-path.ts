import { repoKey } from "../identity/repo-key.ts"

/**
 * Lowercase repo key used in every vault and state path. CONTRACTS §9a.
 */
function vaultRepo(repo: string): string {
  return repoKey(repo)
}

/**
 * Vault-relative path of a PR note. The repo key keeps the file unique across the vault.
 */
export function noteRelativePath(repo: string, number: number): string {
  const name = vaultRepo(repo)
  return `20-Projects/${name}/reviews/${name}-pr-${number}.md`
}

/**
 * Vault-relative path of the brief the skill writes. The harvester only links it.
 */
export function briefRelativePath(repo: string, number: number): string {
  const name = vaultRepo(repo)
  return `20-Projects/${name}/reviews/${name}-pr-${number}-brief.md`
}

/**
 * Vault-relative path of the rendered review lens.
 */
export function lensRelativePath(repo: string): string {
  return `20-Projects/${vaultRepo(repo)}/review-lens.md`
}

/**
 * File name of `<state>/harvest/<key>-<n>.json`. `<key>` is the repo key.
 */
export function harvestJsonName(repo: string, number: number): string {
  return `${vaultRepo(repo)}-${number}.json`
}

/**
 * File name of `<state>/briefs/<key>-<n>-<rest>`. `<key>` is the repo key.
 */
export function briefStateName(repo: string, number: number, rest: string): string {
  return `${vaultRepo(repo)}-${number}-${rest}`
}
