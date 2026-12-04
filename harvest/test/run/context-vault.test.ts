import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect, Layer } from "effect"
import type { HarvestConfig } from "../../src/config/harvest-config.ts"
import { DEFAULT_CODE_IDLE_DAYS, DEFAULT_CODE_MAX_WORKTREES } from "../../src/constants.ts"
import { GithubClient } from "../../src/github/github-client.ts"
import { VaultLogger } from "../../src/log/vault-logger.ts"
import { runContext } from "../../src/run/context-run.ts"
import { offlineCode } from "../helpers/code-layers.ts"
import { samplePull } from "../helpers/sample-pr.ts"

describe("context memory.vaultDir", () => {
  test("resolves a symlinked vault", async () => {
    const root = mkdtempSync(join(tmpdir(), "harvest-ctx-"))
    const real = join(root, "real")
    const link = join(root, "link")
    const state = join(root, "state")
    mkdirSync(real, { recursive: true })
    mkdirSync(state, { recursive: true })
    symlinkSync(real, link)
    writeFileSync(join(state, "patterns.txt"), "# none\n")
    const config: HarvestConfig = {
      vaultDir: link,
      stateDir: state,
      org: "acme",
      ignoreLogins: new Set(["copilot-pull-request-reviewer"]),
      lensBatch: 40,
      lensBatchBytes: 150000,
      lensDropAfter: 4,
      codeIdleDays: DEFAULT_CODE_IDLE_DAYS,
      codeMaxWorktrees: DEFAULT_CODE_MAX_WORKTREES,
      patternsPath: join(state, "patterns.txt"),
      command: { _tag: "context", pr: { owner: "acme", repo: "widget", number: 12 } },
    }
    const client: GithubClient["Service"] = {
      viewerLogin: () => Effect.succeed("ada"),
      searchPullRequests: () => Effect.succeed([]),
      searchIssues: () => Effect.succeed([]),
      fetchPullRequest: () => Effect.succeed(samplePull()),
      fetchDiff: () => Effect.succeed("diff\n"),
      fetchCompare: () => Effect.succeed({ files: [{ path: "src/app.ts", additions: 1, deletions: 0 }], diff: "cmp\n" }),
      callCount: () => Effect.succeed(0),
    }
    try {
      const document = await Effect.runPromise(runContext(config, { owner: "acme", repo: "widget", number: 12 }).pipe(
        Effect.provide(Layer.mergeAll(
          Layer.succeed(VaultLogger, { log: () => Effect.void }),
          Layer.succeed(GithubClient, client),
          nodeServices,
          offlineCode,
        )),
      ))
      expect(document.memory.vaultDir).toBe(realpathSync(real))
      expect(document.memory.notePath).toBe("20-Projects/acme/widget/reviews/acme--widget-pr-12.md")
      expect(document.memory.briefPath).toBe("20-Projects/acme/widget/reviews/acme--widget-pr-12-brief.md")
      expect(document.memory.projectKey).toBe("acme/widget")
      expect(document.memory.flatKey).toBe("acme--widget")
      expect(document.memory.lensPath).toBeNull()
      expect(document.code).toBeNull()
      expect(typeof document.codeError).toBe("string")
      expect(document.pr.author).toBe("grace")
      expect(document.diff.lines).toBe(1)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
