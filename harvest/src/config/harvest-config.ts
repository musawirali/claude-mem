import { Effect } from "effect"
import { DEFAULT_CODE_IDLE_DAYS, DEFAULT_CODE_MAX_WORKTREES, DEFAULT_IGNORE_LOGINS, DEFAULT_LENS_BATCH, DEFAULT_LENS_BATCH_BYTES, DEFAULT_LENS_DROP_AFTER, DEFAULT_STATE_DIR, DEFAULT_VAULT_DIR } from "../constants.ts"
import type { ParsedArgs } from "../cli/parse-args.ts"
import { BadArgumentsError } from "../errors/bad-arguments-error.ts"
import { expandHome } from "./expand-home.ts"
import { orgError, resolveOrg } from "./org-name.ts"
import { positiveInt } from "./positive-int.ts"
import { resolveSetting } from "./resolve-setting.ts"

/** Everything a subcommand needs that does not come from GitHub. */
export interface HarvestConfig {
  readonly vaultDir: string
  readonly stateDir: string
  readonly org: string
  readonly ignoreLogins: ReadonlySet<string>
  readonly lensBatch: number
  readonly lensBatchBytes: number
  readonly lensDropAfter: number
  readonly codeIdleDays: number
  readonly codeMaxWorktrees: number
  readonly patternsPath: string
  readonly command: ParsedArgs["command"]
}

/**
 * Resolves directories and the org. A flag wins, then `VAULT_*`, then `CLAUDE_PLUGIN_OPTION_*`, then the default.
 */
export function harvestConfig(
  args: ParsedArgs,
  env: Readonly<Record<string, string | undefined>>,
  patternsPath: string,
): Effect.Effect<HarvestConfig, BadArgumentsError> {
  const org = resolveOrg(args.org, env)
  const error = orgError(org)
  if (error !== null) return Effect.fail(error)
  return Effect.succeed(readConfig(args, env, patternsPath, org))
}

/**
 * Resolves directories and the org string already chosen.
 */
function readConfig(
  args: ParsedArgs,
  env: Readonly<Record<string, string | undefined>>,
  patternsPath: string,
  org: string,
): HarvestConfig {
  const vaultFlag = args.vault === undefined ? undefined : expandHome(args.vault, env)
  const stateFlag = args.state === undefined ? undefined : expandHome(args.state, env)
  const vaultDir = vaultFlag !== undefined && vaultFlag.length > 0
    ? vaultFlag
    : resolveSetting(env, { vault: "VAULT_DIR", plugin: "CLAUDE_PLUGIN_OPTION_VAULT_DIR" }, DEFAULT_VAULT_DIR)
  const stateDir = stateFlag !== undefined && stateFlag.length > 0
    ? stateFlag
    : resolveSetting(env, { vault: "VAULT_STATE_DIR" }, DEFAULT_STATE_DIR)
  const rawIgnore = env["VAULT_REVIEW_IGNORE_LOGINS"] ?? DEFAULT_IGNORE_LOGINS
  const ignoreLogins = new Set(rawIgnore.split(",").map((item) => item.trim().toLowerCase()).filter((item) => item.length > 0))
  return {
    vaultDir,
    stateDir,
    org,
    ignoreLogins,
    lensBatch: positiveInt(env, "VAULT_LENS_BATCH", DEFAULT_LENS_BATCH),
    lensBatchBytes: positiveInt(env, "VAULT_LENS_BATCH_BYTES", DEFAULT_LENS_BATCH_BYTES),
    lensDropAfter: positiveInt(env, "VAULT_LENS_DROP_AFTER", DEFAULT_LENS_DROP_AFTER),
    codeIdleDays: positiveInt(env, "VAULT_CODE_IDLE_DAYS", DEFAULT_CODE_IDLE_DAYS),
    codeMaxWorktrees: positiveInt(env, "VAULT_CODE_MAX_WORKTREES", DEFAULT_CODE_MAX_WORKTREES),
    patternsPath,
    command: args.command,
  }
}
