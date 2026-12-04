import { spawn, type ChildProcess } from "node:child_process"
import { Effect } from "effect"

/** Text from one cwd git command. A launch failure is null, not an exit code. */
export interface CwdGitResult {
  readonly stdout: string
  readonly exitCode: number
}

/** Runs the two git commands `context --pr <n>` is allowed to run. */
export interface CwdGitRunner {
  readonly run: (cwd: string, args: readonly string[]) => Effect.Effect<CwdGitResult | null>
}

/** Two minutes, matching the code-cache git timeout. */
const CWD_GIT_TIMEOUT_MS = 120_000

const HOOKS_OFF = ["-c", "core.hooksPath=/dev/null"] as const

/** `git config --get-regexp` for `remote.<name>.gh-resolved` = `base`. */
export const GH_RESOLVED_ARGS = [
  ...HOOKS_OFF,
  "config",
  "--get-regexp",
  String.raw`^remote\.[^.]+\.gh-resolved$`,
  "^base$",
] as const

const CONTROL = /[\u0000-\u001f\u007f]/u

/**
 * True when `name` can be passed to `git remote get-url --`.
 * Slashes and a leading `_` are allowed. A leading `-`, whitespace, a control character, or `..` is not.
 */
function safeRemote(name: string): boolean {
  if (name.length === 0 || name.startsWith("-")) return false
  if (/\s/u.test(name) || CONTROL.test(name)) return false
  return name.split("/").every((part) => part.length > 0 && part !== "." && part !== "..")
}

/**
 * `git remote get-url -- <name>` with hooks disabled, or null when `name` is not a safe remote.
 */
export function remoteUrlArgs(name: string): readonly string[] | null {
  if (!safeRemote(name)) return null
  return [...HOOKS_OFF, "remote", "get-url", "--", name]
}

/**
 * Runs git in `cwd` with the caller's environment plus `GIT_TERMINAL_PROMPT=0`.
 * The user's git config stays, so `insteadOf` matches the hooks. A timeout or missing git is null.
 * Interrupting the fiber kills the process.
 */
function runCwdGit(
  cwd: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): Effect.Effect<CwdGitResult | null> {
  return Effect.callback((resume, signal) => spawnGit(cwd, args, env, resume, signal))
}

/**
 * Starts git and resumes with its stdout. The returned effect kills the child if the fiber is interrupted.
 */
function spawnGit(
  cwd: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  resume: (effect: Effect.Effect<CwdGitResult | null>) => void,
  signal: AbortSignal,
): Effect.Effect<void> {
  let child: ChildProcess | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let settled = false
  const stop = (): void => {
    if (child !== undefined) killTree(child)
  }
  const finish = (value: CwdGitResult | null): void => {
    if (settled) return
    settled = true
    if (timer !== undefined) clearTimeout(timer)
    resume(Effect.succeed(value))
  }
  signal.addEventListener("abort", stop)
  try {
    child = spawn("git", [...args], {
      cwd,
      env: cwdGitEnv(env),
      stdio: ["ignore", "pipe", "ignore"],
      detached: true,
    })
  } catch {
    finish(null)
    return Effect.sync(stop)
  }
  const out: Buffer[] = []
  timer = setTimeout(() => {
    stop()
    finish(null)
  }, CWD_GIT_TIMEOUT_MS)
  child.stdout?.on("data", (chunk: Buffer) => {
    out.push(chunk)
  })
  child.on("error", () => {
    finish(null)
  })
  child.on("close", (code) => {
    finish({ stdout: Buffer.concat(out).toString("utf8"), exitCode: code ?? 1 })
  })
  return Effect.sync(stop)
}

/** The parent environment, with prompts disabled. Other `GIT_*` variables stay. */
function cwdGitEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === "string") out[key] = value
  }
  out["GIT_TERMINAL_PROMPT"] = "0"
  return out
}

/** Kills the child and the group it leads. */
function killTree(child: ChildProcess): void {
  const pid = child.pid
  if (pid === undefined) return
  try {
    process.kill(-pid, "SIGKILL")
  } catch {
    child.kill("SIGKILL")
  }
}

/** The production runner. It reads `process.env` when the command runs. */
export const liveCwdGit: CwdGitRunner = {
  run: (cwd, args) => runCwdGit(cwd, args, process.env),
}
