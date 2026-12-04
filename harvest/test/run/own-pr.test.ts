import { describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect, Layer } from "effect"
import type { HarvestConfig } from "../../src/config/harvest-config.ts"
import type { PrRef } from "../../src/domain/pr-ref.ts"
import type { PullRequestRecord } from "../../src/domain/pull-request-record.ts"
import { DEFAULT_CODE_IDLE_DAYS, DEFAULT_CODE_MAX_WORKTREES, EXIT_OWN_PR } from "../../src/constants.ts"
import { exitCodeFor } from "../../src/errors/exit-code-for.ts"
import { GithubClient } from "../../src/github/github-client.ts"
import { VaultLogger } from "../../src/log/vault-logger.ts"
import { runContext } from "../../src/run/context-run.ts"
import { offlineCode } from "../helpers/code-layers.ts"
import { harvest } from "../../src/run/harvest-run.ts"
import type { HarvestSummary } from "../../src/run/harvest-summary.ts"
import { samplePull } from "../helpers/sample-pr.ts"

const OWN: PrRef = { owner: "acme", repo: "widget", number: 12 }
const OTHER: PrRef = { owner: "acme", repo: "widget", number: 14 }

/**
 * A temp vault and state dir holding only the scrubber patterns.
 */
function dirs(): { readonly root: string; readonly vault: string; readonly state: string } {
  const root = mkdtempSync(join(tmpdir(), "harvest-own-"))
  const state = join(root, "state")
  mkdirSync(state, { recursive: true })
  writeFileSync(join(state, "patterns.txt"), "# none\n")
  return { root, vault: join(root, "vault"), state }
}

/**
 * Every file under a directory. A missing directory is empty.
 */
function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return []
  const found: string[] = []
  for (const name of readdirSync(dir)) {
    const target = join(dir, name)
    if (statSync(target).isDirectory()) found.push(...filesUnder(target))
    else found.push(target)
  }
  return found
}

/**
 * Sync or context config. A window sync sets `--since` so the clock does not matter.
 */
function config(vault: string, state: string, command: HarvestConfig["command"]): HarvestConfig {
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
    command,
  }
}

/**
 * A pull request opened by `login`. The rest of the fixture is someone else's review.
 */
function openedBy(login: string, number: number): PullRequestRecord {
  return { ...samplePull(), authorLogin: login, number }
}

/**
 * A client whose viewer is `ada`. Search returns `refs`. Fetch returns the matching fixture.
 */
function client(pulls: ReadonlyMap<number, PullRequestRecord>, refs: readonly PrRef[]): GithubClient["Service"] {
  return {
    viewerLogin: () => Effect.succeed("ada"),
    searchPullRequests: () => Effect.succeed(refs),
    searchIssues: () => Effect.succeed([]),
    fetchPullRequest: (ref) => Effect.succeed(pulls.get(ref.number) ?? samplePull()),
    fetchDiff: () => Effect.succeed("diff\n"),
    fetchCompare: () => Effect.succeed({ files: [], diff: "" }),
    callCount: () => Effect.succeed(0),
  }
}

/**
 * Runs sync and records log lines.
 */
function runSync(options: HarvestConfig, github: GithubClient["Service"], lines: string[]): Promise<HarvestSummary> {
  const logger = Layer.succeed(VaultLogger, { log: (message) => Effect.sync(() => { lines.push(message) }) })
  return Effect.runPromise(harvest(options).pipe(Effect.provide(Layer.mergeAll(logger, Layer.succeed(GithubClient, github), nodeServices, offlineCode))))
}

describe("own pull requests", () => {
  test("sync --pr on my own pull request skips it and writes nothing", async () => {
    const { root, vault, state } = dirs()
    const lines: string[] = []
    const pulls = new Map([[OWN.number, openedBy("ada", OWN.number)]])
    try {
      const summary = await runSync(config(vault, state, { _tag: "sync", since: undefined, days: undefined, pr: OWN }), client(pulls, []), lines)
      expect(summary.skipped).toBe(1)
      expect(summary.changed).toEqual([])
      expect(lines).toContain("skip acme/widget#12 own PR")
      expect(filesUnder(vault)).toEqual([])
      expect(filesUnder(state)).toEqual([join(state, "patterns.txt")])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("context on my own pull request exits 6 and writes nothing", async () => {
    const { root, vault, state } = dirs()
    const lines: string[] = []
    const pulls = new Map([[OWN.number, openedBy("Ada", OWN.number)]])
    const logger = Layer.succeed(VaultLogger, { log: (message) => Effect.sync(() => { lines.push(message) }) })
    const program = runContext(config(vault, state, { _tag: "context", pr: OWN }), OWN).pipe(
      Effect.provide(Layer.mergeAll(logger, Layer.succeed(GithubClient, client(pulls, [])), nodeServices, offlineCode)),
    )
    try {
      const error = await Effect.runPromise(Effect.flip(program))
      expect(error._tag).toBe("OwnPrError")
      if (error._tag !== "OwnPrError") throw new Error(error.message)
      expect(error.message).toBe("own PR: acme/widget#12")
      expect(exitCodeFor(error)).toBe(6)
      expect(EXIT_OWN_PR).toBe(6)
      expect(lines).toContain("skip acme/widget#12 own PR")
      expect(filesUnder(vault)).toEqual([])
      expect(filesUnder(state)).toEqual([join(state, "patterns.txt")])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("a window hit authored by me in another case is skipped, and someone else's pull request is saved", async () => {
    const { root, vault, state } = dirs()
    const lines: string[] = []
    const pulls = new Map([
      [OWN.number, openedBy("Ada", OWN.number)],
      [OTHER.number, openedBy("grace", OTHER.number)],
    ])
    try {
      const summary = await runSync(
        config(vault, state, { _tag: "sync", since: "2026-11-01T00:00:00Z", days: undefined, pr: undefined }),
        client(pulls, [OWN, OTHER]),
        lines,
      )
      expect(summary.skipped).toBe(1)
      expect(summary.changed).toEqual(["acme/widget#14"])
      expect(lines).toContain("skip acme/widget#12 own PR")
      expect(existsSync(join(vault, "20-Projects/acme/widget/reviews/acme--widget-pr-12.md"))).toBe(false)
      expect(existsSync(join(state, "harvest/acme/widget-12.json"))).toBe(false)
      expect(existsSync(join(vault, "20-Projects/acme/widget/reviews/acme--widget-pr-14.md"))).toBe(true)
      expect(existsSync(join(state, "harvest/acme/widget-14.json"))).toBe(true)
      const hashes = savedHashes(join(state, "review-sync.json"))
      expect(hashes.has("acme/widget#12")).toBe(false)
      expect(hashes.get("acme/widget#14")?.length).toBe(64)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

/**
 * Hash values from a review-sync file.
 */
function savedHashes(path: string): ReadonlyMap<string, string> {
  const value: unknown = JSON.parse(readFileSync(path, "utf8"))
  if (typeof value !== "object" || value === null || Array.isArray(value) || !("hashes" in value)) throw new Error("review-sync.json")
  const hashes = value.hashes
  if (typeof hashes !== "object" || hashes === null || Array.isArray(hashes)) throw new Error("review-sync.json")
  const out = new Map<string, string>()
  for (const [key, item] of Object.entries(hashes)) {
    if (typeof item !== "string") throw new Error("review-sync.json")
    out.set(key, item)
  }
  return out
}
