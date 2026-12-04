import { GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM, GIT_LFS_SKIP_SMUDGE, GIT_TERMINAL_PROMPT } from "./constants.ts"

/** Parent variables a git child may see. No `GIT_*` key is copied. */
const KEPT: readonly string[] = [
  "PATH", "HOME", "TMPDIR", "LANG", "LC_ALL",
  "GH_HOST", "GH_TOKEN", "GITHUB_TOKEN", "GH_CONFIG_DIR",
  "XDG_CONFIG_HOME", "XDG_DATA_HOME",
  "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "ALL_PROXY",
  "https_proxy", "http_proxy", "no_proxy", "all_proxy",
  "SSL_CERT_FILE", "SSL_CERT_DIR",
]

/**
 * The environment of one git child. The parent `GIT_*` settings are dropped.
 * System and global git config are turned off. A proxy in the environment is kept.
 */
export function gitChildEnv(parent: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const env: Record<string, string> = {
    GIT_CONFIG_NOSYSTEM,
    GIT_CONFIG_GLOBAL,
    GIT_TERMINAL_PROMPT,
    GIT_LFS_SKIP_SMUDGE,
  }
  for (const key of KEPT) copyEnv(env, parent, key)
  return env
}

/**
 * Copies one parent variable when it is set.
 */
function copyEnv(env: Record<string, string>, parent: Readonly<Record<string, string | undefined>>, key: string): void {
  const value = parent[key]
  if (value !== undefined) env[key] = value
}
