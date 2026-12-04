import { spawn, type ChildProcess } from "node:child_process"
import { codeFailure, type CodeError } from "./code-error.ts"

/** Text captured from one child process. */
export interface ProcessText {
  readonly stdout: string
  readonly stderr: string
  readonly exitCode: number
}

/**
 * Runs `command` with `args` and a replaced environment. No shell.
 * The pipes have no size cap. A timeout kills the process group.
 */
export function runProcess(
  command: string,
  args: readonly string[],
  env: Record<string, string>,
  timeoutMs: number,
): Promise<ProcessText> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, [...args], { env, stdio: ["ignore", "pipe", "pipe"], detached: true })
    const timer = setTimeout(() => {
      killTree(child)
      reject(new Error("git timed out"))
    }, timeoutMs)
    collect(child, timer, resolve, reject)
  })
}

/**
 * A missing binary is reported as "not on PATH". Other launch errors stay one line.
 */
export function processFailure(command: string, error: unknown): CodeError {
  if (isEnoent(error)) return codeFailure(`${command} is not on PATH`)
  if (error instanceof Error) return codeFailure(error.message)
  return codeFailure(`${command} failed`)
}

/**
 * True when Node could not find the executable.
 */
function isEnoent(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT"
}

/**
 * Kills the child and the group it leads.
 */
function killTree(child: ChildProcess): void {
  const pid = child.pid
  if (pid === undefined) return
  try {
    process.kill(-pid, "SIGKILL")
  } catch {
    child.kill("SIGKILL")
  }
}

/**
 * Buffers both pipes and resolves on close. The first result wins.
 */
function collect(
  child: ChildProcess,
  timer: ReturnType<typeof setTimeout>,
  resolve: (text: ProcessText) => void,
  reject: (error: unknown) => void,
): void {
  const out: Buffer[] = []
  const err: Buffer[] = []
  let settled = false
  const finish = (ok: boolean, value: ProcessText | unknown): void => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    if (ok && isProcessText(value)) resolve(value)
    else reject(value)
  }
  child.stdout?.on("data", (chunk: Buffer) => { out.push(chunk) })
  child.stderr?.on("data", (chunk: Buffer) => { err.push(chunk) })
  child.on("error", (error) => { finish(false, error) })
  child.on("close", (code) => {
    finish(true, { stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8"), exitCode: code ?? 1 })
  })
}

/**
 * True when the close handler built a process result.
 */
function isProcessText(value: ProcessText | unknown): value is ProcessText {
  return typeof value === "object" && value !== null && "exitCode" in value
}
