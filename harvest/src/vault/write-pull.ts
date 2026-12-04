import { Effect } from "effect"
import type { FileSystem } from "effect/FileSystem"
import type { Path } from "effect/Path"
import { VaultWriteError } from "../errors/vault-write-error.ts"
import type { HarvestedPr } from "../model/harvested-pr.ts"
import { atomicWrite } from "./atomic-write.ts"
import { harvestJsonName, noteRelativePath } from "./note-path.ts"

/**
 * Writes the note and the harvested JSON. Both writes are atomic. The note is the whole file.
 */
export function writePull(
  fs: FileSystem,
  path: Path,
  vaultDir: string,
  stateDir: string,
  doc: HarvestedPr,
  note: string,
): Effect.Effect<void, VaultWriteError> {
  const notePath = path.join(vaultDir, ...noteRelativePath(doc.owner, doc.repo, doc.number).split("/"))
  const jsonPath = path.join(stateDir, "harvest", harvestJsonName(doc.owner, doc.repo, doc.number))
  return Effect.gen(function* () {
    yield* atomicWrite(fs, path, jsonPath, `${JSON.stringify(doc)}\n`)
    yield* atomicWrite(fs, path, notePath, note)
  })
}
