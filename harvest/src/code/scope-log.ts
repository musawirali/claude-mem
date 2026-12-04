import path from "node:path"
import { Effect, FileSystem } from "effect"
import { LOG_FILE_NAME } from "../constants.ts"
import { formatLogLine } from "../log/format-log-line.ts"

/**
 * Writes one scope-map line to stderr and the vault log. The line must not start with ERROR.
 */
export function logScope(stateDir: string, message: string): Effect.Effect<void, never, FileSystem.FileSystem> {
  const line = formatLogLine(Date.now(), message)
  return Effect.gen(function* () {
    yield* Effect.sync(() => {
      process.stderr.write(`${line}\n`)
    })
    yield* append(stateDir, line)
  })
}

/**
 * Appends the line. A missing log directory is created. A write failure is ignored.
 */
function append(stateDir: string, line: string): Effect.Effect<void, never, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    yield* fs.makeDirectory(stateDir, { recursive: true }).pipe(Effect.ignore)
    yield* fs.writeFileString(path.join(stateDir, LOG_FILE_NAME), `${line}\n`, { flag: "a" }).pipe(Effect.ignore)
  })
}
