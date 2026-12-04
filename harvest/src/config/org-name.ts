import { USAGE } from "../cli/usage.ts"
import { DEFAULT_ORG } from "../constants.ts"
import { BadArgumentsError } from "../errors/bad-arguments-error.ts"

/** A GitHub owner name, or empty. Empty means no `org:` qualifier. */
const ORG_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/

/**
 * Resolves the org. `--org` wins even when empty, then `VAULT_GITHUB_ORG` even when empty,
 * then `github_org` when that key is present in config.json, then empty.
 */
export function resolveOrg(
  orgFlag: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
  savedOrg: string | undefined,
): string {
  if (orgFlag !== undefined) return orgFlag
  const fromEnv = env["VAULT_GITHUB_ORG"]
  if (fromEnv !== undefined) return fromEnv
  if (savedOrg !== undefined) return savedOrg
  return DEFAULT_ORG
}

/**
 * Exit 2 when a set org is not a GitHub owner name. Empty is allowed.
 */
export function orgError(org: string): BadArgumentsError | null {
  if (org.length === 0 || ORG_NAME.test(org)) return null
  return new BadArgumentsError({ message: `org must be a GitHub owner name\n${USAGE}` })
}
