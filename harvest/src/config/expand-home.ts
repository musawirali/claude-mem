/**
 * The home directory from the environment. Empty when neither variable is set.
 */
function homeDir(env: Readonly<Record<string, string | undefined>>): string {
  return env["HOME"] ?? env["USERPROFILE"] ?? ""
}

/**
 * Expands a leading `~` to the home directory. Other paths are returned unchanged.
 */
export function expandHome(value: string, env: Readonly<Record<string, string | undefined>>): string {
  if (value === "~") return homeDir(env)
  if (value.startsWith("~/")) return `${homeDir(env)}${value.slice(1)}`
  return value
}
