import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect, Layer } from "effect"
import type { HarvestConfig } from "../../src/config/harvest-config.ts"
import { DEFAULT_CODE_IDLE_DAYS, DEFAULT_CODE_MAX_WORKTREES } from "../../src/constants.ts"
import type { PrRef } from "../../src/domain/pr-ref.ts"
import { GithubClient } from "../../src/github/github-client.ts"
import { VaultLogger } from "../../src/log/vault-logger.ts"
import { harvest } from "../../src/run/harvest-run.ts"
import { offlineCode } from "../helpers/code-layers.ts"
import { samplePull } from "../helpers/sample-pr.ts"

const NEWER: PrRef = { owner: "acme", repo: "widget", number: 9 }
const OLDER: PrRef = { owner: "acme", repo: "widget", number: 8 }

/**
 * A temp vault and state dir.
 */
function dirs(): { readonly root: string; readonly vault: string; readonly state: string } {
  const root = mkdtempSync(join(tmpdir(), "harvest-rescan-"))
  const state = join(root, "state")
  mkdirSync(join(state, "harvest"), { recursive: true })
  writeFileSync(join(state, "patterns.txt"), "# none\n")
  return { root, vault: join(root, "vault"), state }
}

/**
 * Harvested JSON for a pull request the search will not return.
 */
function harvested(ref: PrRef): string {
  return `${JSON.stringify({
    owner: ref.owner,
    repo: ref.repo,
    number: ref.number,
    title: "t",
    myLastActivity: "2026-01-01",
    reviews: [],
    threads: [],
    issueComments: [],
    files: [{ path: "src/app.ts", additions: 1, deletions: 0 }],
  })}\n`
}

/**
 * Writes a brief and sets its mtime.
 */
function brief(vault: string, ref: PrRef, mtime: Date): void {
  const file = join(vault, "20-Projects", ref.owner, ref.repo, "reviews", `${ref.owner}--${ref.repo}-pr-${ref.number}-brief.md`)
  mkdirSync(join(file, ".."), { recursive: true })
  writeFileSync(file, "## Brief 2026-12-01\n- [feedback] noise: check the lock\n")
  utimesSync(file, mtime, mtime)
}

/**
 * Sync config. Search is empty unless the client says otherwise.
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
    command: { _tag: "sync", since: "2026-11-01T00:00:00Z", days: undefined, pr },
  }
}

describe("brief rescan", () => {
  test("a full sync fetches a brief the search did not return, and leaves an older brief", async () => {
    const { root, vault, state } = dirs()
    writeFileSync(join(state, "review-sync.json"), '{"layout":2,"lastSyncedAt":"2026-06-01T00:00:00Z","login":"ada","retry":{},"hashes":{}}\n')
    mkdirSync(join(state, "harvest", "acme"), { recursive: true })
    writeFileSync(join(state, "harvest", "acme", "widget-9.json"), harvested(NEWER))
    writeFileSync(join(state, "harvest", "acme", "widget-8.json"), harvested(OLDER))
    brief(vault, NEWER, new Date("2026-12-01T00:00:00Z"))
    brief(vault, OLDER, new Date("2026-01-01T00:00:00Z"))
    const fetched: number[] = []
    const client: GithubClient["Service"] = {
      viewerLogin: () => Effect.succeed("ada"),
      searchPullRequests: () => Effect.succeed([]),
      searchIssues: () => Effect.succeed([]),
      fetchPullRequest: (ref) => {
        fetched.push(ref.number)
        return Effect.succeed({ ...samplePull(), number: ref.number, owner: ref.owner, repo: ref.repo })
      },
      fetchDiff: () => Effect.succeed(""),
      fetchCompare: () => Effect.succeed({ files: [], diff: "" }),
      callCount: () => Effect.succeed(0),
    }
    try {
      const summary = await Effect.runPromise(harvest(config(vault, state)).pipe(Effect.provide(Layer.mergeAll(
        Layer.succeed(VaultLogger, { log: () => Effect.void }),
        Layer.succeed(GithubClient, client),
        nodeServices,
        offlineCode,
      ))))
      expect(fetched).toEqual([9])
      expect(summary.scanned).toBe(1)
      expect(summary.changed).toEqual(["acme/widget#9"])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("sync --pr does not rescan other briefs", async () => {
    const { root, vault, state } = dirs()
    writeFileSync(join(state, "review-sync.json"), '{"lastSyncedAt":"2026-06-01T00:00:00Z","login":"ada","retry":{},"hashes":{}}\n')
    writeFileSync(join(state, "harvest", "widget-9.json"), harvested(NEWER))
    brief(vault, NEWER, new Date("2026-12-01T00:00:00Z"))
    const fetched: number[] = []
    const asked: PrRef = { owner: "acme", repo: "widget", number: 12 }
    const client: GithubClient["Service"] = {
      viewerLogin: () => Effect.succeed("ada"),
      searchPullRequests: () => Effect.succeed([NEWER]),
      searchIssues: () => Effect.succeed([]),
      fetchPullRequest: (ref) => {
        fetched.push(ref.number)
        return Effect.succeed({ ...samplePull(), number: ref.number })
      },
      fetchDiff: () => Effect.succeed(""),
      fetchCompare: () => Effect.succeed({ files: [], diff: "" }),
      callCount: () => Effect.succeed(0),
    }
    try {
      await Effect.runPromise(harvest(config(vault, state, asked)).pipe(Effect.provide(Layer.mergeAll(
        Layer.succeed(VaultLogger, { log: () => Effect.void }),
        Layer.succeed(GithubClient, client),
        nodeServices,
        offlineCode,
      ))))
      expect(fetched).toEqual([12])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
