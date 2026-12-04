import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Effect, Layer } from "effect"
import { codeFailure } from "../../src/code/code-error.ts"
import { CodeRemote } from "../../src/code/code-remote.ts"
import { FILE_PROTOCOL_NEVER } from "../../src/code/file-protocol.ts"
import { RepoQuery } from "../../src/code/repo-query.ts"
import { IdentityListsService, parseNameList } from "../../src/identity/lists.ts"

const SHARED = join(import.meta.dir, "../../../plugin/shared")

/** The shared name lists, fixed for tests so a missing file is not logged. */
export const fixedLists = Layer.succeed(IdentityListsService, {
  markers: parseNameList(readFileSync(join(SHARED, "workspace-markers.txt"), "utf8")),
  manifests: parseNameList(readFileSync(join(SHARED, "project-manifests.txt"), "utf8")),
})

/** A remote and a query that never call git or GitHub. */
export const offlineCode = Layer.mergeAll(
  fixedLists,
  Layer.succeed(CodeRemote, {
    urlFor: () => "https://github.com/example-org/example-repo.git",
    fileProtocol: FILE_PROTOCOL_NEVER,
  }),
  Layer.succeed(RepoQuery, {
    branch: () => Effect.fail(codeFailure("offline")),
    tree: () => Effect.fail(codeFailure("offline")),
    rootFile: () => Effect.succeed(undefined),
  }),
)
