import { DEFAULT_VAULT_DIR } from "../constants.ts"
import { expandHome } from "./expand-home.ts"

/**
 * A non-empty environment value, or the fallback. A leading `~` is expanded.
 * An empty string does not count as set.
 */
export function resolveSetting(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
  fallback: string,
): string {
  const fromEnv = env[name]
  if (fromEnv !== undefined && fromEnv.length > 0) return expandHome(fromEnv, env)
  return expandHome(fallback, env)
}

/**
 * Vault directory. A non-empty `--vault` wins, then a non-empty `VAULT_DIR`,
 * then a non-empty saved `vault_dir`, then the default. A leading `~` is expanded.
 */
export function resolveVaultDir(
  vaultFlag: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
  savedVault: string | undefined,
): string {
  if (vaultFlag !== undefined) {
    const expanded = expandHome(vaultFlag, env)
    if (expanded.length > 0) return expanded
  }
  const saved = savedVault !== undefined && savedVault.length > 0 ? savedVault : DEFAULT_VAULT_DIR
  return resolveSetting(env, "VAULT_DIR", saved)
}
