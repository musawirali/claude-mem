import { Effect, Sink, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

const encoder = new TextEncoder()

/**
 * One fake `gh` process. stdout is the raw bytes `spawnGh` reads.
 */
export function ghHandle(stdout: Uint8Array, stderr: string, code: number): ChildProcessSpawner.ChildProcessHandle {
  const exit = ChildProcessSpawner.ExitCode(code)
  const status: ChildProcessSpawner.ExitStatus = { _tag: "Exited", code: exit }
  return ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(1),
    exitCode: Effect.succeed(exit),
    exitStatus: Effect.succeed(status),
    isRunning: Effect.succeed(false),
    kill: () => Effect.void,
    stdin: Sink.drain,
    stdout: Stream.succeed(stdout),
    stderr: Stream.succeed(encoder.encode(stderr)),
    all: Stream.empty,
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
    unref: Effect.succeed(Effect.void),
  })
}

/**
 * An `gh api --include` payload. The body is the JSON `runGhOnce` classifies.
 */
export function httpBytes(status: number, body: string): Uint8Array {
  return encoder.encode(`HTTP/2.0 ${status} \r\n\r\n${body}`)
}

/**
 * True when the command's stdin is a byte stream. This is the test boundary for `ChildProcess` stdin.
 */
function isByteStream(value: unknown): value is Stream.Stream<Uint8Array, never, never> {
  return Stream.isStream(value)
}

/**
 * True when stdin was passed as `{ stream }` instead of a bare stream.
 */
function isStdinConfig(value: unknown): value is { readonly stream: unknown } {
  return typeof value === "object" && value !== null && "stream" in value
}

/**
 * The byte stream on a command, when the production code set one.
 */
function byteStream(input: unknown): Stream.Stream<Uint8Array, never, never> | null {
  if (isByteStream(input)) return input
  if (isStdinConfig(input) && isByteStream(input.stream)) return input.stream
  return null
}

/**
 * Argument words of a standard command. A piped command has none.
 */
export function commandWords(command: ChildProcess.Command): readonly string[] {
  if (!ChildProcess.isStandardCommand(command)) return []
  const words: string[] = []
  for (const word of command.args) {
    if (typeof word !== "string") return []
    words.push(word)
  }
  return words
}

/**
 * Decodes the stdin stream the command will send to `gh`. Empty when the call is a GET.
 */
export function commandStdin(command: ChildProcess.Command): Effect.Effect<string> {
  if (!ChildProcess.isStandardCommand(command)) return Effect.succeed("")
  const stream = byteStream(command.options.stdin)
  if (stream === null) return Effect.succeed("")
  return Stream.mkUint8Array(stream).pipe(
    Effect.map((bytes) => new TextDecoder().decode(bytes)),
    Effect.orElseSucceed(() => ""),
  )
}
