import { USAGE } from "../cli/usage.ts"
import { DEFAULT_ORG } from "../constants.ts"
import { BadArgumentsError } from "../errors/bad-arguments-error.ts"

/** A GitHub owner name, or empty. Empty means no `org:` qualifier. */
const ORG_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/

/**
 * Resolves the org. `--org ""` and an explicit empty `VAULT_GITHUB_ORG` both mean every repo.
 * An unset flag falls through to the env, then the plugin option, then the empty default.
 */
export function resolveOrg(
  orgFlag: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
): string {
  if (orgFlag !== undefined) return orgFlag
  const fromVault = env["VAULT_GITHUB_ORG"]
  if (fromVault !== undefined) return fromVault
  const fromPlugin = env["CLAUDE_PLUGIN_OPTION_GITHUB_ORG"]
  if (fromPlugin !== undefined) return fromPlugin
  return DEFAULT_ORG
}

/**
 * Exit 2 when a set org is not a GitHub owner name. Empty is allowed.
 */
export function orgError(org: string): BadArgumentsError | null {
  if (org.length === 0 || ORG_NAME.test(org)) return null
  return new BadArgumentsError({ message: `org must be a GitHub owner name\n${USAGE}` })
}
