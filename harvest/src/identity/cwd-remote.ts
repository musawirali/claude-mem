import { Effect } from "effect"
import { trimAscii } from "./ascii.ts"
import { GH_RESOLVED_ARGS, remoteUrlArgs, type CwdGitRunner } from "./cwd-git.ts"
import { repoKeyFromUrl } from "./remote-key.ts"

const BASE_LINE = /^remote\.([^.]+)\.gh-resolved[ \t]+base$/u
const FALLBACKS = ["origin", "upstream"] as const

/**
 * The project key of the current directory, using the same remote order as the hooks.
 * Null when no remote yields a key, including when the directory is not a git repo.
 * Returns on the first remote whose URL parses, and ignores config stdout unless git exited 0.
 */
export function resolveCwdProjectKey(cwd: string, runner: CwdGitRunner): Effect.Effect<string | null> {
  return Effect.gen(function* () {
    const config = yield* runner.run(cwd, GH_RESOLVED_ARGS)
    const bases = config !== null && config.exitCode === 0 ? baseNames(config.stdout) : []
    for (const name of wanted(bases)) {
      const url = yield* remoteUrl(cwd, runner, name)
      if (url === null) continue
      const key = repoKeyFromUrl(url)
      if (key !== null) return key
    }
    return null
  })
}

/** Remote names whose `gh-resolved` value is `base`, in the order git printed them. */
function baseNames(stdout: string): readonly string[] {
  const names: string[] = []
  for (const raw of stdout.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw
    const name = BASE_LINE.exec(line)?.[1]
    if (name !== undefined && remoteUrlArgs(name) !== null) names.push(name)
  }
  return names
}

/** gh-resolved names sorted, then origin, then upstream, without duplicates. */
function wanted(bases: readonly string[]): readonly string[] {
  const names = [...bases].sort()
  for (const name of FALLBACKS) {
    if (!names.includes(name)) names.push(name)
  }
  return names
}

/** The URL of one remote, or null when git has no such remote or the name is unsafe. */
function remoteUrl(cwd: string, runner: CwdGitRunner, name: string): Effect.Effect<string | null> {
  return Effect.gen(function* () {
    const args = remoteUrlArgs(name)
    if (args === null) return null
    const result = yield* runner.run(cwd, args)
    if (result === null || result.exitCode !== 0) return null
    const url = trimAscii(result.stdout)
    return url.length === 0 ? null : url
  })
}
