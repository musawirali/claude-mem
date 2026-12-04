import { Effect, FileSystem } from "effect"
import { DEFAULT_CODE_IDLE_DAYS, DEFAULT_CODE_MAX_WORKTREES, DEFAULT_IGNORE_LOGINS, DEFAULT_LENS_BATCH, DEFAULT_LENS_BATCH_BYTES, DEFAULT_LENS_DROP_AFTER, DEFAULT_STATE_DIR } from "../constants.ts"
import type { ParsedArgs } from "../cli/parse-args.ts"
import { BadArgumentsError } from "../errors/bad-arguments-error.ts"
import { expandHome } from "./expand-home.ts"
import { orgError, resolveOrg } from "./org-name.ts"
import { positiveInt } from "./positive-int.ts"
import { resolveSetting, resolveVaultDir } from "./resolve-setting.ts"
import { readSavedSettings } from "./saved-settings.ts"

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
 * Resolves directories and the org. State comes first, because `config.json` lives in it.
 * Vault and org then check the flag, then `VAULT_*`, then `config.json`, then the default.
 */
export function harvestConfig(
  args: ParsedArgs,
  env: Readonly<Record<string, string | undefined>>,
  patternsPath: string,
): Effect.Effect<HarvestConfig, BadArgumentsError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const stateDir = resolveStateDir(args, env)
    const saved = yield* readSavedSettings(stateDir)
    const org = resolveOrg(args.org, env, saved.org)
    const error = orgError(org)
    if (error !== null) return yield* error
    return finishConfig(args, env, patternsPath, stateDir, saved.vaultDir, org)
  })
}

/**
 * State directory. A non-empty `--state` wins, then `VAULT_STATE_DIR`, then the default.
 */
function resolveStateDir(
  args: ParsedArgs,
  env: Readonly<Record<string, string | undefined>>,
): string {
  const stateFlag = args.state === undefined ? undefined : expandHome(args.state, env)
  if (stateFlag !== undefined && stateFlag.length > 0) return stateFlag
  return resolveSetting(env, "VAULT_STATE_DIR", DEFAULT_STATE_DIR)
}

/**
 * The remaining settings, once the state directory and org are known.
 */
function finishConfig(
  args: ParsedArgs,
  env: Readonly<Record<string, string | undefined>>,
  patternsPath: string,
  stateDir: string,
  savedVault: string | undefined,
  org: string,
): HarvestConfig {
  const rawIgnore = env["VAULT_REVIEW_IGNORE_LOGINS"] ?? DEFAULT_IGNORE_LOGINS
  const ignoreLogins = new Set(rawIgnore.split(",").map((item) => item.trim().toLowerCase()).filter((item) => item.length > 0))
  return {
    vaultDir: resolveVaultDir(args.vault, env, savedVault),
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
