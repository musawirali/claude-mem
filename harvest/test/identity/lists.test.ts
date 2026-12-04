import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "bun:test"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect, FileSystem, Layer, Path } from "effect"
import { LOG_FILE_NAME } from "../../src/constants.ts"
import { LISTS_MISSING } from "../../src/identity/constants.ts"
import { IdentityListsLive, IdentityListsService, loadIdentityListsFrom, parseNameList, type IdentityLists } from "../../src/identity/lists.ts"
import { VaultLogger } from "../../src/log/vault-logger.ts"
import { vaultLoggerLive } from "../../src/log/vault-logger-live.ts"

/**
 * Non-empty lines in this run's vault.log. A missing file is an empty log.
 */
function logLines(state: string): readonly string[] {
  const file = join(state, LOG_FILE_NAME)
  if (!existsSync(file)) return []
  return readFileSync(file, "utf8").split("\n").filter((line) => line.length > 0)
}

/**
 * Runs a list load with the real vault logger, so a line reaches stderr and vault.log.
 */
function runLogged<A>(
  state: string,
  effect: Effect.Effect<A, never, FileSystem.FileSystem | Path.Path | VaultLogger>,
): Promise<A> {
  const platform = nodeServices
  const logger = vaultLoggerLive(state).pipe(Layer.provide(platform))
  return Effect.runPromise(effect.pipe(Effect.provide(Layer.mergeAll(logger, platform))))
}

/**
 * Forwards one stdout write and remembers the chunk. A callback is invoked after the write.
 */
function forwardStdout(
  write: typeof process.stdout.write,
  chunk: string | Uint8Array,
  encodingOrDone?: BufferEncoding | ((error?: Error | null) => void),
  done?: (error?: Error | null) => void,
): boolean {
  const callback = typeof encodingOrDone === "function" ? encodingOrDone : done
  const encoding = typeof encodingOrDone === "string" ? encodingOrDone : undefined
  if (encoding !== undefined && callback !== undefined) return write.call(process.stdout, chunk, encoding, callback)
  if (encoding !== undefined) return write.call(process.stdout, chunk, encoding)
  const wrote = write.call(process.stdout, chunk)
  if (callback !== undefined) callback()
  return wrote
}

/**
 * Stdout written while `run` is in progress. The bytes are still forwarded.
 */
async function stdoutDuring(run: () => Promise<void>): Promise<string> {
  const chunks: string[] = []
  const stdout = process.stdout
  const previous = stdout.write
  stdout.write = (chunk: string | Uint8Array, encodingOrDone?: BufferEncoding | ((error?: Error | null) => void), done?: (error?: Error | null) => void): boolean => {
    chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"))
    return forwardStdout(previous, chunk, encodingOrDone, done)
  }
  try {
    await run()
    return chunks.join("")
  } finally {
    stdout.write = previous
  }
}

/**
 * Builds the lists layer once and reads the service twice. The layer effect runs once.
 */
function readLayerTwice(dir: string): Effect.Effect<IdentityLists, never, FileSystem.FileSystem | Path.Path | VaultLogger> {
  const layer = Layer.effect(IdentityListsService, loadIdentityListsFrom(dir))
  return Effect.gen(function* () {
    yield* IdentityListsService
    return yield* IdentityListsService
  }).pipe(Effect.provide(layer))
}

describe.serial("identity lists", () => {
  test("skips blanks and comments", () => {
    expect(parseNameList("# comment\n\n  package.json  \r\n# again\npnpm-workspace.yaml\n")).toEqual(
      new Set(["package.json", "pnpm-workspace.yaml"]),
    )
  })

  test("loads the shared lists next to the plugin", async () => {
    const state = mkdtempSync(join(tmpdir(), "identity-shared-"))
    const lists = await runLogged(state, Effect.gen(function* () {
      return yield* IdentityListsService
    }).pipe(Effect.provide(IdentityListsLive)))
    expect(lists.markers.has("pnpm-workspace.yaml")).toBe(true)
    expect(lists.manifests.has("package.json")).toBe(true)
    expect(lists.manifests.has("go.mod")).toBe(true)
    expect(logLines(state).filter((line) => line.includes(LISTS_MISSING))).toEqual([])
  })

  test("a missing file logs one ERROR from the layer and leaves stdout clean", async () => {
    const dir = mkdtempSync(join(tmpdir(), "identity-lists-"))
    const state = mkdtempSync(join(tmpdir(), "identity-log-"))
    writeFileSync(join(dir, "workspace-markers.txt"), "pnpm-workspace.yaml\n")
    let lists: IdentityLists | undefined
    const stdout = await stdoutDuring(async () => {
      lists = await runLogged(state, readLayerTwice(dir))
    })
    expect(lists?.markers.size).toBe(0)
    expect(lists?.manifests.size).toBe(0)
    const lines = logLines(state)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain(LISTS_MISSING)
    expect(stdout).not.toContain(LISTS_MISSING)
  })

  test("comment-only files stay empty and do not log", async () => {
    const dir = mkdtempSync(join(tmpdir(), "identity-blank-"))
    const state = mkdtempSync(join(tmpdir(), "identity-blank-log-"))
    writeFileSync(join(dir, "workspace-markers.txt"), "# none\n")
    writeFileSync(join(dir, "project-manifests.txt"), "# none\n")
    const lists = await runLogged(state, loadIdentityListsFrom(dir))
    expect(lists.markers.size).toBe(0)
    expect(lists.manifests.size).toBe(0)
    expect(logLines(state).filter((line) => line.includes(LISTS_MISSING))).toEqual([])
  })
})
