import path from "node:path"
import { Effect, FileSystem } from "effect"
import { codeFailure, type CodeError } from "./code-error.ts"

/**
 * Creates a file when it is missing and sets both timestamps to `nowMs`.
 */
export function touchFile(file: string, nowMs: number): Effect.Effect<void, CodeError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    yield* fs.makeDirectory(path.dirname(file), { recursive: true }).pipe(Effect.mapError((error) => codeFailure(error.message)))
    const exists = yield* fs.exists(file).pipe(Effect.mapError((error) => codeFailure(error.message)))
    if (!exists) yield* fs.writeFileString(file, "").pipe(Effect.mapError((error) => codeFailure(error.message)))
    const date = new Date(nowMs)
    yield* fs.utimes(file, date, date).pipe(Effect.mapError((error) => codeFailure(error.message)))
  })
}

/**
 * Sets a directory's modification time. The directory must already exist.
 */
export function touchDir(dir: string, nowMs: number): Effect.Effect<void, CodeError, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const date = new Date(nowMs)
    yield* fs.utimes(dir, date, date).pipe(Effect.mapError((error) => codeFailure(error.message)))
  })
}
