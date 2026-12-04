import { Effect, FileSystem, Path, Schema } from "effect"
import { VaultWriteError } from "../errors/vault-write-error.ts"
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
 * Reads every `<state>/harvest/*.json` that decodes. The directory may be missing.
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
    const names = yield* fs.readDirectory(directory).pipe(
      Effect.mapError((error) => new VaultWriteError({ message: error.message, path: directory })),
    )
    const docs: HarvestedPr[] = []
    for (const name of names) {
      if (!name.endsWith(".json")) continue
      const text = yield* fs.readFileString(path.join(directory, name)).pipe(
        Effect.mapError((error) => new VaultWriteError({ message: error.message, path: name })),
      )
      const parsed = parseDoc(text)
      const decoded = yield* Schema.decodeUnknownEffect(HarvestedPr)(parsed).pipe(Effect.option)
      if (decoded._tag === "Some") docs.push(decoded.value)
    }
    return docs
  })
}
