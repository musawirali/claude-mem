import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect } from "effect"
import type { HarvestConfig } from "../../src/config/harvest-config.ts"
import { DEFAULT_CODE_IDLE_DAYS, DEFAULT_CODE_MAX_WORKTREES } from "../../src/constants.ts"
import type { PrRef } from "../../src/domain/pr-ref.ts"
import { GithubApiError } from "../../src/errors/github-api-error.ts"
import type { GithubClient } from "../../src/github/github-client.ts"
import { botOnlyPull, samplePull } from "../helpers/sample-pr.ts"
import { runHarvest } from "../helpers/run-harvest.ts"

/**
 * Copies a JSON object of strings.
 */
function stringsOf(value: unknown): Record<string, string> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null
  const out: Record<string, string> = {}
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== "string") return null
    out[key] = item
  }
  return out
}

/**
 * Copies a JSON object of numbers.
 */
function numbersOf(value: unknown): Record<string, number> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null
  const out: Record<string, number> = {}
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== "number") return null
    out[key] = item
  }
  return out
}

/**
 * Reads the sync file. Throws when the shape is not the one the writer emits.
 */
function readState(text: string): { lastSyncedAt: string; retry: Record<string, number>; hashes: Record<string, string> } {
  const value: unknown = JSON.parse(text)
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("review-sync.json")
  const lastSyncedAt = "lastSyncedAt" in value && typeof value.lastSyncedAt === "string" ? value.lastSyncedAt : null
  const retry = "retry" in value ? numbersOf(value.retry) : null
  const hashes = "hashes" in value ? stringsOf(value.hashes) : null
  if (lastSyncedAt === null || retry === null || hashes === null) throw new Error("review-sync.json")
  return { lastSyncedAt, retry, hashes }
}

const REFS: readonly PrRef[] = [
  { owner: "acme", repo: "widget", number: 12 },
  { owner: "acme", repo: "widget", number: 13 },
]

/**
 * A temp vault and state dir, removed when the test ends.
 */
function dirs(): { readonly vault: string; readonly state: string } {
  const root = mkdtempSync(join(tmpdir(), "harvest-"))
  const state = join(root, "state")
  mkdirSync(state, { recursive: true })
  writeFileSync(join(state, "patterns.txt"), "# none\n")
  return { vault: join(root, "vault"), state }
}

/**
 * Config for a sync. `--since` is set so the window does not depend on the clock.
 */
function config(vault: string, state: string, pr?: PrRef): HarvestConfig {
  return {
    vaultDir: vault,
    stateDir: state,
    org: "acme",
    ignoreLogins: new Set(["copilot-pull-request-reviewer"]),
    lensBatch: 40,
    lensBatchBytes: 150000,
    lensDropAfter: 4,
    codeIdleDays: DEFAULT_CODE_IDLE_DAYS,
    codeMaxWorktrees: DEFAULT_CODE_MAX_WORKTREES,
    patternsPath: join(state, "patterns.txt"),
    command: {
      _tag: "sync",
      since: pr === undefined ? "2026-11-01T00:00:00Z" : undefined,
      days: undefined,
      pr,
    },
  }
}

/**
 * Search returns the old fixtures only when the window starts more than two seconds ago.
 */
function recentOnly(fetched: number[], windows: number[]): GithubClient["Service"] {
  return {
    ...client(),
    searchPullRequests: (_base, startMs) => {
      windows.push(startMs)
      return Effect.succeed(Date.now() - startMs > 2_000 ? REFS : [])
    },
    fetchPullRequest: (ref) => {
      fetched.push(ref.number)
      return Effect.succeed(samplePull())
    },
  }
}

/**
 * A client that returns the two synthetic pull requests.
 */
function client(): GithubClient["Service"] {
  return {
    viewerLogin: () => Effect.succeed("ada"),
    searchPullRequests: () => Effect.succeed(REFS),
    searchIssues: () => Effect.succeed([]),
    fetchPullRequest: (ref) => Effect.succeed(ref.number === 13 ? botOnlyPull() : samplePull()),
    fetchDiff: () => Effect.succeed(""),
    fetchCompare: () => Effect.succeed({ files: [], diff: "" }),
    callCount: () => Effect.succeed(0),
  }
}

describe("harvest sync", () => {
  test("a second run changes nothing and rewrites the note whole", async () => {
    const { vault, state } = dirs()
    try {
      const first = await runHarvest(config(vault, state), client())
      expect(first.changed).toEqual(["acme/widget#12"])
      expect(first.skipped).toBe(1)
      expect(first.since).toBe("2026-11-01T00:00:00Z")
      const notePath = join(vault, "20-Projects/acme/widget/reviews/acme--widget-pr-12.md")
      const harvested = join(state, "harvest/acme/widget-12.json")
      expect(readFileSync(notePath, "utf8").includes("author:")).toBe(false)
      expect(readFileSync(harvested, "utf8").includes("\"who\":\"me\"")).toBe(true)
      writeFileSync(notePath, `${readFileSync(notePath, "utf8")}My brief stays.\n`)
      const second = await runHarvest(config(vault, state), client())
      expect(second.changed).toEqual([])
      expect(readFileSync(notePath, "utf8").includes("My brief stays.")).toBe(false)
    } finally {
      rmSync(join(vault, ".."), { recursive: true, force: true })
    }
  })

  test("--pr updates the hash and leaves lastSyncedAt and retry alone", async () => {
    const { vault, state } = dirs()
    const stateFile = join(state, "review-sync.json")
    writeFileSync(stateFile, '{"layout":2,"lastSyncedAt":"2026-10-01T00:00:00Z","login":"ada","retry":{"acme/widget#9":1},"hashes":{}}\n')
    try {
      await runHarvest(config(vault, state, { owner: "acme", repo: "widget", number: 12 }), client())
      const saved = readState(readFileSync(stateFile, "utf8"))
      expect(saved.lastSyncedAt).toBe("2026-10-01T00:00:00Z")
      expect(saved.retry).toEqual({ "acme/widget#9": 1 })
      expect(saved.hashes["acme/widget#12"]?.length).toBe(64)
    } finally {
      rmSync(join(vault, ".."), { recursive: true, force: true })
    }
  })

  test("a search failure leaves lastSyncedAt where it was", async () => {
    const { vault, state } = dirs()
    const stateFile = join(state, "review-sync.json")
    const seeded = '{"lastSyncedAt":"2026-10-01T00:00:00Z","login":"ada","retry":{},"hashes":{}}\n'
    writeFileSync(stateFile, seeded)
    const failing: GithubClient["Service"] = {
      ...client(),
      searchPullRequests: () => Effect.fail(new GithubApiError({ message: "Retry-After too long", status: 429 })),
    }
    try {
      await expect(runHarvest(config(vault, state), failing)).rejects.toBeInstanceOf(GithubApiError)
      expect(readFileSync(stateFile, "utf8")).toBe(seeded)
    } finally {
      rmSync(join(vault, ".."), { recursive: true, force: true })
    }
  })

  test("a fetch failure stays in retry and the finished search still advances lastSyncedAt", async () => {
    const { vault, state } = dirs()
    const stateFile = join(state, "review-sync.json")
    writeFileSync(stateFile, '{"lastSyncedAt":"2026-10-01T00:00:00Z","login":"ada","retry":{},"hashes":{}}\n')
    const failing: GithubClient["Service"] = {
      ...client(),
      fetchPullRequest: () => Effect.fail(new GithubApiError({ message: "boom", status: 500 })),
    }
    try {
      const summary = await runHarvest(config(vault, state), failing)
      expect(summary.retrying).toBe(2)
      const saved = readState(readFileSync(stateFile, "utf8"))
      expect(saved.lastSyncedAt).not.toBe("2026-10-01T00:00:00Z")
      expect(saved.retry["acme/widget#12"]).toBe(1)
      expect(saved.retry["acme/widget#13"]).toBe(1)
    } finally {
      rmSync(join(vault, ".."), { recursive: true, force: true })
    }
  })

  test("--days 0 sets lastSyncedAt and harvests nothing older", async () => {
    const { vault, state } = dirs()
    const stateFile = join(state, "review-sync.json")
    writeFileSync(stateFile, '{"lastSyncedAt":"2020-01-01T00:00:00Z","login":"ada","retry":{},"hashes":{}}\n')
    const fetched: number[] = []
    const windows: number[] = []
    const zero = config(vault, state)
    try {
      const summary = await runHarvest(
        { ...zero, command: { _tag: "sync", since: undefined, days: 0, pr: undefined } },
        recentOnly(fetched, windows),
      )
      const saved = readState(readFileSync(stateFile, "utf8"))
      expect(summary.scanned).toBe(0)
      expect(summary.changed).toEqual([])
      expect(summary.since).toBe(saved.lastSyncedAt)
      expect(Math.abs(Date.now() - Date.parse(saved.lastSyncedAt))).toBeLessThan(5_000)
      expect(windows).toEqual([Date.parse(summary.since), Date.parse(summary.since)])
      expect(fetched).toEqual([])
    } finally {
      rmSync(join(vault, ".."), { recursive: true, force: true })
    }
  })
})
