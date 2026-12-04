import { Effect, FileSystem } from "effect"
import { VaultWriteError } from "../errors/vault-write-error.ts"
import { loadPatterns, scrubText } from "./secret-scrubber.ts"

/**
 * Loads the shared pattern file. A missing file or a bad line fails the run before any write.
 */
export function loadScrubber(patternsPath: string): Effect.Effect<(text: string) => string, VaultWriteError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const text = yield* fs.readFileString(patternsPath).pipe(
      Effect.mapError((error) => new VaultWriteError({ message: `secret patterns: ${error.message}`, path: patternsPath })),
    )
    const loaded = loadPatterns(text)
    if (!loaded.ok) {
      return yield* new VaultWriteError({ message: `secret pattern failed to compile: ${loaded.line}`, path: patternsPath })
    }
    return (value: string) => scrubText(value, loaded.patterns)
  })
}
