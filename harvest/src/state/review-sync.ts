import { Effect, FileSystem, Path } from "effect"
import { STATE_FILE_NAME } from "../constants.ts"
import { VaultWriteError } from "../errors/vault-write-error.ts"
import { atomicWrite } from "../vault/atomic-write.ts"
import { readOptional } from "../vault/read-optional.ts"

/** The sync cursor. Missing files and bad timestamps leave `lastSyncedAt` unset. */
export interface ReviewSync {
  readonly lastSyncedAt: string | undefined
  readonly login: string | undefined
  readonly retry: ReadonlyMap<string, number>
  readonly hashes: ReadonlyMap<string, string>
}

const EMPTY: ReviewSync = { lastSyncedAt: undefined, login: undefined, retry: new Map(), hashes: new Map() }

/**
 * True for a plain object. Arrays are not maps.
 */
function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * Copies a JSON object of strings. Returns null when a value is not a string.
 */
function stringMap(value: unknown): ReadonlyMap<string, string> | null {
  if (!isObject(value)) return null
  const map = new Map<string, string>()
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== "string") return null
    map.set(key, item)
  }
  return map
}

/**
 * Copies a JSON object of integers. Returns null when a value is not an integer.
 */
function numberMap(value: unknown): ReadonlyMap<string, number> | null {
  if (!isObject(value)) return null
  const map = new Map<string, number>()
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== "number" || !Number.isInteger(item)) return null
    map.set(key, item)
  }
  return map
}

/**
 * Parses JSON without throwing.
 */
function parseJson(text: string): unknown | undefined {
  try {
    const value: unknown = JSON.parse(text)
    return value
  } catch {
    return undefined
  }
}

/**
 * Reads the sync file. A missing or unreadable file is an empty cursor, not a failed run.
 */
export function readReviewSync(stateDir: string): Effect.Effect<ReviewSync, VaultWriteError, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const text = yield* readOptional(fs, path.join(stateDir, STATE_FILE_NAME))
    if (text === null) return EMPTY
    const parsed = parseJson(text)
    if (!isObject(parsed)) return EMPTY
    const hashes = stringMap(parsed["hashes"]) ?? new Map<string, string>()
    const retry = numberMap(parsed["retry"]) ?? new Map<string, number>()
    const lastSyncedAt = typeof parsed["lastSyncedAt"] === "string" ? parsed["lastSyncedAt"] : undefined
    const login = typeof parsed["login"] === "string" ? parsed["login"] : undefined
    return { lastSyncedAt, login, retry, hashes }
  })
}

/**
 * Writes the sync file atomically. Key order matches the contract.
 */
export function writeReviewSync(stateDir: string, sync: ReviewSync): Effect.Effect<void, VaultWriteError, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const body = {
      lastSyncedAt: sync.lastSyncedAt ?? "",
      login: sync.login ?? "",
      retry: Object.fromEntries(sync.retry),
      hashes: Object.fromEntries(sync.hashes),
    }
    yield* atomicWrite(fs, path, path.join(stateDir, STATE_FILE_NAME), `${JSON.stringify(body)}\n`)
  })
}
