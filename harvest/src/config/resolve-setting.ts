import { expandHome } from "./expand-home.ts"

/** Names a setting can be given under, in the order the contract checks them. */
export interface SettingNames {
  readonly vault?: string
  readonly plugin?: string
}

/**
 * Resolves one setting: `VAULT_*`, then `CLAUDE_PLUGIN_OPTION_*`, then the default.
 * A leading `~` is expanded. An empty string does not count as set.
 */
export function resolveSetting(
  env: Readonly<Record<string, string | undefined>>,
  names: SettingNames,
  fallback: string,
): string {
  const fromVault = names.vault === undefined ? undefined : env[names.vault]
  if (fromVault !== undefined && fromVault.length > 0) return expandHome(fromVault, env)
  const fromPlugin = names.plugin === undefined ? undefined : env[names.plugin]
  if (fromPlugin !== undefined && fromPlugin.length > 0) return expandHome(fromPlugin, env)
  return expandHome(fallback, env)
}
