import { Effect, FileSystem, Path } from "effect"
import { REVIEW_SYNC_LAYOUT, STATE_FILE_NAME } from "../constants.ts"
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

/** A cursor plus whether lens state must be cleared before it is used. */
export interface LoadedReviewSync {
  readonly sync: ReviewSync
  readonly resetLens: boolean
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
 * True when `layout` is the current review-sync layout number.
 */
function currentLayout(value: unknown): boolean {
  return value === REVIEW_SYNC_LAYOUT
}

/**
 * A cursor that keeps login and drops everything a full sync must rebuild.
 */
function dropped(login: string | undefined): ReviewSync {
  return { lastSyncedAt: undefined, login, retry: new Map(), hashes: new Map() }
}

/**
 * Reads one object. A stale layout drops the cursor and asks the caller to clear lens state.
 */
function fromObject(parsed: Readonly<Record<string, unknown>>): LoadedReviewSync {
  const login = typeof parsed["login"] === "string" ? parsed["login"] : undefined
  if (!currentLayout(parsed["layout"])) return { sync: dropped(login), resetLens: true }
  const hashes = stringMap(parsed["hashes"]) ?? new Map<string, string>()
  const retry = numberMap(parsed["retry"]) ?? new Map<string, number>()
  const lastSyncedAt = typeof parsed["lastSyncedAt"] === "string" ? parsed["lastSyncedAt"] : undefined
  return { sync: { lastSyncedAt, login, retry, hashes }, resetLens: false }
}

/**
 * Reads the sync file. A missing or unreadable file is an empty cursor, not a failed run.
 * A file with no `layout`, or a layout other than 2, drops the cursor and sets `resetLens`.
 */
export function readReviewSync(stateDir: string): Effect.Effect<LoadedReviewSync, VaultWriteError, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const text = yield* readOptional(fs, path.join(stateDir, STATE_FILE_NAME))
    if (text === null) return { sync: EMPTY, resetLens: false }
    const parsed = parseJson(text)
    if (!isObject(parsed)) return { sync: EMPTY, resetLens: false }
    return fromObject(parsed)
  })
}

/**
 * Writes the sync file atomically. Key order matches the contract, layout first.
 */
export function writeReviewSync(stateDir: string, sync: ReviewSync): Effect.Effect<void, VaultWriteError, FileSystem.FileSystem | Path.Path> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const body = {
      layout: REVIEW_SYNC_LAYOUT,
      lastSyncedAt: sync.lastSyncedAt ?? "",
      login: sync.login ?? "",
      retry: Object.fromEntries(sync.retry),
      hashes: Object.fromEntries(sync.hashes),
    }
    yield* atomicWrite(fs, path, path.join(stateDir, STATE_FILE_NAME), `${JSON.stringify(body)}\n`)
  })
}
