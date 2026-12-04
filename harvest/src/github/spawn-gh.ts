import { Effect, Stream } from "effect"
import type { PlatformError } from "effect/PlatformError"
import type * as Scope from "effect/Scope"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { GhUnavailableError } from "../errors/gh-unavailable-error.ts"
import { GithubApiError } from "../errors/github-api-error.ts"
import { readOnlyRefusal } from "./read-only-guard.ts"
import type { AttemptError } from "./retry-schedule.ts"

/** Spawn failure when the `gh` binary itself cannot be found. The POST was not sent. */
export const GH_NOT_ON_PATH = "gh is not on PATH"

/** The slice of the spawner the harvester uses. Captured so client methods need no extra services. */
export interface GhSpawner {
  readonly spawn: (
    command: ChildProcess.Command,
  ) => Effect.Effect<ChildProcessSpawner.ChildProcessHandle, PlatformError, Scope.Scope>
}

/** One `gh` process. stdout stays bytes so a file body is not decoded. */
export interface GhSpawned {
  readonly stdout: Uint8Array
  readonly stderr: string
  readonly exitCode: number
}

/**
 * The `gh` command. Stdin is set only for the review POST, which sends JSON with `--input -`.
 */
function ghCommand(args: readonly string[], stdin: Uint8Array | undefined): ChildProcess.Command {
  if (stdin === undefined) return ChildProcess.make("gh", [...args])
  return ChildProcess.make("gh", [...args], { stdin: Stream.succeed(stdin) })
}

/**
 * Runs a read. A refused argument list never starts `gh`.
 * The review POST calls `spawnGh` and is the only unguarded path.
 */
export function spawnGhRead(
  spawner: GhSpawner,
  args: readonly string[],
): Effect.Effect<GhSpawned, AttemptError> {
  const refused = readOnlyRefusal(args)
  if (refused !== null) return Effect.fail(new GithubApiError({ message: refused, status: 0 }))
  return spawnGh(spawner, args)
}

/**
 * Runs `gh` once. A missing binary is exit 3. Both pipes are read together so a full buffer cannot stall the process.
 */
export function spawnGh(
  spawner: GhSpawner,
  args: readonly string[],
  stdin?: Uint8Array,
): Effect.Effect<GhSpawned, AttemptError> {
  return Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* spawner.spawn(ghCommand(args, stdin)).pipe(Effect.mapError(spawnFailure))
      return yield* readPipes(handle)
    }),
  )
}

/**
 * Reads both pipes and the exit code together.
 */
function readPipes(handle: ChildProcessSpawner.ChildProcessHandle): Effect.Effect<GhSpawned, GithubApiError> {
  return Effect.all(
    [Stream.mkUint8Array(handle.stdout), Stream.mkString(Stream.decodeText(handle.stderr)), handle.exitCode],
    { concurrency: "unbounded" },
  ).pipe(
    Effect.map(([stdout, stderr, exitCode]) => ({ stdout, stderr, exitCode: Number(exitCode) })),
    Effect.mapError((error: PlatformError) => new GithubApiError({ message: error.message, status: 0 })),
  )
}

/**
 * A missing `gh` binary is exit 3. Any other spawn failure is an API error.
 */
function spawnFailure(error: PlatformError): AttemptError {
  return error.reason._tag === "NotFound"
    ? new GhUnavailableError({ message: GH_NOT_ON_PATH })
    : new GithubApiError({ message: error.message, status: 0 })
}
