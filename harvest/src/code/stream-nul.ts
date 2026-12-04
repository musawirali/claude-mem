import { spawn, type ChildProcess } from "node:child_process"
import { StringDecoder } from "node:string_decoder"

/** NUL-separated stdout, parsed as it arrives, plus stderr. */
export interface NulProcess {
  readonly parts: readonly string[]
  readonly stderr: string
  readonly exitCode: number
}

/** One incomplete record carried across chunks. */
export interface NulBuild {
  readonly parts: string[]
  tail: string
}

/**
 * Appends one stdout chunk. A path split across chunks stays one path.
 * Multibyte characters are decoded with `decoder` before the split.
 */
export function writeNulChunk(build: NulBuild, decoder: StringDecoder, chunk: Uint8Array): void {
  pushNul(build, decoder.write(chunk))
}

/**
 * Appends one stdout chunk. A path split across chunks stays one path.
 */
export function pushNul(build: NulBuild, chunk: string): void {
  const pieces = (build.tail + chunk).split("\0")
  build.tail = pieces.pop() ?? ""
  for (const piece of pieces) {
    if (piece.length > 0) build.parts.push(piece)
  }
}

/**
 * Keeps a final record that was not followed by NUL.
 */
export function finishNul(build: NulBuild): void {
  if (build.tail.length > 0) build.parts.push(build.tail)
  build.tail = ""
}

/**
 * Runs `command` and splits stdout on NUL as chunks arrive. No shell, no size cap.
 * A timeout kills the process group.
 */
export function runNulProcess(
  command: string,
  args: readonly string[],
  env: Record<string, string>,
  timeoutMs: number,
): Promise<NulProcess> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, [...args], { env, stdio: ["ignore", "pipe", "pipe"], detached: true })
    const timer = setTimeout(() => {
      killTree(child)
      reject(new Error("git timed out"))
    }, timeoutMs)
    collectNul(child, timer, resolve, reject)
  })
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
 * Parses stdout as it arrives. The first result wins.
 */
function collectNul(
  child: ChildProcess,
  timer: ReturnType<typeof setTimeout>,
  resolve: (text: NulProcess) => void,
  reject: (error: unknown) => void,
): void {
  const build: NulBuild = { parts: [], tail: "" }
  const decoder = new StringDecoder("utf8")
  const err: Buffer[] = []
  let settled = false
  const finish = (ok: boolean, value: NulProcess | unknown): void => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    if (ok && isNul(value)) resolve(value)
    else reject(value)
  }
  child.stdout?.on("data", (chunk: Buffer) => { writeNulChunk(build, decoder, chunk) })
  child.stderr?.on("data", (chunk: Buffer) => { err.push(chunk) })
  child.on("error", (error) => { finish(false, error) })
  child.on("close", (code) => {
    pushNul(build, decoder.end())
    closeNul(build, err, code, finish)
  })
}

/**
 * Flushes the last path and resolves.
 */
function closeNul(
  build: NulBuild,
  err: readonly Buffer[],
  code: number | null,
  finish: (ok: boolean, value: NulProcess) => void,
): void {
  finishNul(build)
  finish(true, { parts: build.parts, stderr: Buffer.concat(err).toString("utf8"), exitCode: code ?? 1 })
}

/**
 * True when the close handler built a NUL result.
 */
function isNul(value: NulProcess | unknown): value is NulProcess {
  return typeof value === "object" && value !== null && "exitCode" in value && "parts" in value
}
