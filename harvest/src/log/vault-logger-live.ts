import { Effect, FileSystem, Layer, Path } from "effect"
import { LOG_FILE_NAME } from "../constants.ts"
import { formatLogLine } from "./format-log-line.ts"
import { VaultLogger } from "./vault-logger.ts"

/**
 * Writes each event to stderr and appends it to `<state>/vault.log`.
 * The state directory is the `--state` directory for this run.
 */
export function vaultLoggerLive(stateDir: string): Layer.Layer<VaultLogger, never, FileSystem.FileSystem | Path.Path> {
  return Layer.effect(
    VaultLogger,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const logPath = path.join(stateDir, LOG_FILE_NAME)
      return {
        log: (message: string) =>
          Effect.gen(function* () {
            const line = formatLogLine(Date.now(), message)
            yield* Effect.sync(() => {
              process.stderr.write(`${line}\n`)
            })
            yield* fs.makeDirectory(stateDir, { recursive: true }).pipe(Effect.ignore)
            yield* fs.writeFileString(logPath, `${line}\n`, { flag: "a" }).pipe(Effect.ignore)
          }),
      }
    }),
  )
}
