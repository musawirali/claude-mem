import { Effect, FileSystem, Path, Schema } from "effect"
import { VaultWriteError } from "../errors/vault-write-error.ts"
import { isPathInside } from "../fs/path-inside.ts"
import { isRealDirectory, realOwnerNames } from "../fs/real-owner.ts"
import { HarvestedPr } from "../model/harvested-pr.ts"

/**
 * Parses one harvested file. A bad file is skipped by the caller.
 */
function parseDoc(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text)
    return value
  } catch {
    return undefined
  }
}

/**
 * Reads every `<state>/harvest/<owner>/*.json` that decodes.
 * Files directly in `harvest/` are the old layout and are ignored.
 */
export function readHarvestDocs(stateDir: string): Effect.Effect<readonly HarvestedPr[], VaultWriteError, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = path.join(stateDir, "harvest")
    const exists = yield* fs.exists(directory).pipe(
      Effect.mapError((error) => new VaultWriteError({ message: error.message, path: directory })),
    )
    if (!exists) return []
    if (!(yield* isRealDirectory(directory))) return []
    const docs: HarvestedPr[] = []
    for (const owner of yield* realOwnerNames(directory)) {
      const ownerDir = path.join(directory, owner)
      const ownerReal = yield* fs.realPath(ownerDir).pipe(
        Effect.mapError((error) => new VaultWriteError({ message: error.message, path: ownerDir })),
      )
      const names = yield* fs.readDirectory(ownerDir).pipe(
        Effect.mapError((error) => new VaultWriteError({ message: error.message, path: ownerDir })),
      )
      for (const name of names) {
        if (!name.endsWith(".json")) continue
        const decoded = yield* readOne(fs, ownerReal, path.join(ownerDir, name))
        if (decoded !== undefined) docs.push(decoded)
      }
    }
    return docs
  })
}

/**
 * One harvested file, or undefined when it does not decode or its real path leaves the owner directory.
 */
function readOne(fs: FileSystem.FileSystem, ownerReal: string, file: string): Effect.Effect<HarvestedPr | undefined, VaultWriteError> {
  return Effect.gen(function* () {
    if (!(yield* fileInside(fs, ownerReal, file))) return undefined
    const text = yield* fs.readFileString(file).pipe(
      Effect.mapError((error) => new VaultWriteError({ message: error.message, path: file })),
    )
    const decoded = yield* Schema.decodeUnknownEffect(HarvestedPr)(parseDoc(text)).pipe(Effect.option)
    return decoded._tag === "Some" ? decoded.value : undefined
  })
}

/**
 * True when `file` is a real file whose canonical path stays inside `ownerReal`.
 */
function fileInside(fs: FileSystem.FileSystem, ownerReal: string, file: string): Effect.Effect<boolean, VaultWriteError> {
  return Effect.gen(function* () {
    const info = yield* fs.lstat(file).pipe(
      Effect.mapError((error) => new VaultWriteError({ message: error.message, path: file })),
    )
    if (info.type !== "File") return false
    const real = yield* fs.realPath(file).pipe(
      Effect.mapError((error) => new VaultWriteError({ message: error.message, path: file })),
    )
    return isPathInside(ownerReal, real)
  })
}
