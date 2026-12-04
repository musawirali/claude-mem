import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "bun:test"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect, Exit, Layer } from "effect"
import type { HarvestConfig } from "../../src/config/harvest-config.ts"
import { codeFailure } from "../../src/code/code-error.ts"
import { CodeRemote } from "../../src/code/code-remote.ts"
import type { FileProtocol } from "../../src/code/file-protocol.ts"
import { RepoQuery } from "../../src/code/repo-query.ts"
import { DEFAULT_CODE_IDLE_DAYS, DEFAULT_CODE_MAX_WORKTREES } from "../../src/constants.ts"
import type { PullRequestRecord } from "../../src/domain/pull-request-record.ts"
import { GithubClient } from "../../src/github/github-client.ts"
import { VaultLogger } from "../../src/log/vault-logger.ts"
import { runContext } from "../../src/run/context-run.ts"
import type { ContextDocument } from "../../src/run/context-document.ts"
import { fixedLists } from "../helpers/code-layers.ts"
import { samplePull } from "../helpers/sample-pr.ts"

const REF = { owner: "example-org", repo: "example-repo", number: 1 }
const fileProtocol: FileProtocol = "always"

/**
 * Environment for fixture commits. Not the git child the cache starts.
 */
function gitEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === "string") env[key] = value
  }
  env["GIT_AUTHOR_NAME"] = "Test"
  env["GIT_AUTHOR_EMAIL"] = "t@example.com"
  env["GIT_COMMITTER_NAME"] = "Test"
  env["GIT_COMMITTER_EMAIL"] = "t@example.com"
  return env
}

/**
 * One git command for the fixture.
 */
function git(args: readonly string[], cwd?: string): string {
  return execFileSync("git", [...args], { cwd, encoding: "utf8", env: gitEnv() }).trim()
}

/**
 * A bare remote with one commit on `refs/pull/1/head`.
 */
function remoteWithReadme(root: string, attributes?: string): { readonly remote: string; readonly sha: string } {
  const remote = join(root, "remote.git")
  const seed = join(root, "seed")
  git(["init", "--bare", remote])
  git(["init", seed])
  writeFileSync(join(seed, "README.md"), "one\n")
  if (attributes !== undefined) writeFileSync(join(seed, ".gitattributes"), attributes)
  git(["add", "."], seed)
  git(["commit", "-m", "one"], seed)
  const sha = git(["rev-parse", "HEAD"], seed)
  git(["remote", "add", "origin", remote], seed)
  git(["push", "origin", "HEAD:refs/heads/main"], seed)
  git(["push", "origin", "HEAD:refs/pull/1/head"], seed)
  return { remote, sha }
}

/**
 * Context config aimed at the local fixture repository.
 */
function config(vault: string, state: string): HarvestConfig {
  return {
    vaultDir: vault,
    stateDir: state,
    org: "example-org",
    ignoreLogins: new Set(["copilot-pull-request-reviewer"]),
    lensBatch: 40,
    lensBatchBytes: 150000,
    lensDropAfter: 4,
    codeIdleDays: DEFAULT_CODE_IDLE_DAYS,
    codeMaxWorktrees: DEFAULT_CODE_MAX_WORKTREES,
    patternsPath: join(state, "patterns.txt"),
    command: { _tag: "context", pr: REF },
  }
}

/**
 * The sample pull request at a real commit.
 */
function pull(sha: string): PullRequestRecord {
  const base = samplePull()
  const commit = base.commits[0]
  return {
    ...base,
    owner: REF.owner,
    repo: REF.repo,
    number: REF.number,
    headSha: sha,
    commits: commit === undefined ? [] : [{ ...commit, oid: sha }],
  }
}

/**
 * A file remote. Only a test layer may allow `file://`.
 */
function fileRemote(url: string) {
  return Layer.succeed(CodeRemote, { urlFor: () => url, fileProtocol })
}

/**
 * No GitHub calls for the scope map.
 */
function offlineQuery() {
  return Layer.succeed(RepoQuery, {
    branch: () => Effect.fail(codeFailure("offline")),
    tree: () => Effect.fail(codeFailure("offline")),
    rootFile: () => Effect.succeed(undefined),
  })
}

/**
 * Runs context against a local remote.
 */
function briefEffect(vault: string, state: string, record: PullRequestRecord, remoteUrl: string) {
  const client: GithubClient["Service"] = {
    viewerLogin: () => Effect.succeed("ada"),
    searchPullRequests: () => Effect.succeed([]),
    searchIssues: () => Effect.succeed([]),
    fetchPullRequest: () => Effect.succeed(record),
    fetchDiff: () => Effect.succeed("diff\n"),
    fetchCompare: () => Effect.succeed({ files: [], diff: "" }),
    callCount: () => Effect.succeed(0),
  }
  return runContext(config(vault, state), REF).pipe(Effect.provide(Layer.mergeAll(
    Layer.succeed(VaultLogger, { log: () => Effect.void }),
    Layer.succeed(GithubClient, client),
    nodeServices,
    fileRemote(remoteUrl),
    offlineQuery(),
    fixedLists,
  )))
}

/**
 * Runs context against a local remote.
 */
function runBrief(vault: string, state: string, record: PullRequestRecord, remoteUrl: string): Promise<ContextDocument> {
  return Effect.runPromise(briefEffect(vault, state, record, remoteUrl))
}

/**
 * Vault and state directories for one context run.
 */
function dirs(root: string): { readonly vault: string; readonly state: string } {
  const vault = join(root, "vault")
  const state = join(root, "state")
  mkdirSync(vault, { recursive: true })
  mkdirSync(state, { recursive: true })
  writeFileSync(join(state, "patterns.txt"), "# none\n")
  return { vault, state }
}

/**
 * The worktree context handed the brief.
 */
function worktreeOf(document: ContextDocument): string {
  if (document.code === null) throw new Error(document.codeError ?? "code is null")
  return document.code.worktree
}

describe("context code cache", () => {
  test("a remote url that does not exist gives code null, one codeError line, and context exits 0", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-miss-clone-"))
    const { vault, state } = dirs(root)
    const missing = join(root, "missing.git")
    const sha = "0123456789abcdef0123456789abcdef01234567"
    try {
      const exit = await Effect.runPromise(Effect.exit(briefEffect(vault, state, pull(sha), `file://${missing}`)))
      expect(Exit.isSuccess(exit)).toBe(true)
      if (Exit.isFailure(exit)) return
      expect(exit.value.code).toBeNull()
      const message = exit.value.codeError ?? ""
      expect(message.length).toBeGreaterThan(0)
      expect(message.includes("\n")).toBe(false)
      expect(exit.value.pr.number).toBe(1)
      expect(exit.value.diff.lines).toBe(1)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("a worktree folder without .ready is replaced before the brief reads it", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-ctx-partial-"))
    const { remote, sha } = remoteWithReadme(root)
    const { vault, state } = dirs(root)
    try {
      const first = await runBrief(vault, state, pull(sha), `file://${remote}`)
      const tree = worktreeOf(first)
      rmSync(`${tree}.ready`)
      writeFileSync(join(tree, "README.md"), "partial\n")
      const second = await runBrief(vault, state, pull(sha), `file://${remote}`)
      expect(worktreeOf(second)).toBe(tree)
      expect(readFileSync(join(tree, "README.md"), "utf8")).toBe("one\n")
      expect(existsSync(`${tree}.ready`)).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("a smudge filter in HOME/.gitconfig does not run during context", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-ctx-filter-"))
    const marker = join(root, "smudged")
    const home = join(root, "home")
    mkdirSync(join(home, "git"), { recursive: true })
    const filter = `[filter "evil"]\n\tsmudge = touch ${shellQuote(marker)}; cat\n\tclean = cat\n`
    writeFileSync(join(home, ".gitconfig"), filter)
    writeFileSync(join(home, "git", "config"), filter)
    const { remote, sha } = remoteWithReadme(root, "* filter=evil\n")
    const control = join(root, "control")
    execFileSync("git", ["clone", remote, control], { env: controlEnv(home) })
    expect(existsSync(marker)).toBe(true)
    rmSync(marker)
    const { vault, state } = dirs(root)
    const savedHome = process.env["HOME"]
    const savedXdg = process.env["XDG_CONFIG_HOME"]
    process.env["HOME"] = home
    process.env["XDG_CONFIG_HOME"] = home
    try {
      const document = await runBrief(vault, state, pull(sha), `file://${remote}`)
      expect(existsSync(marker)).toBe(false)
      expect(readFileSync(join(worktreeOf(document), "README.md"), "utf8")).toBe("one\n")
    } finally {
      restoreEnv("HOME", savedHome)
      restoreEnv("XDG_CONFIG_HOME", savedXdg)
      rmSync(root, { recursive: true, force: true })
    }
  })
})

/**
 * Quotes a path for the smudge command.
 */
function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}

/**
 * A checkout that does read the temp home's git config, so the filter is real.
 */
function controlEnv(home: string): Record<string, string> {
  const env = gitEnv()
  delete env["GIT_CONFIG_GLOBAL"]
  delete env["GIT_CONFIG_SYSTEM"]
  env["HOME"] = home
  env["XDG_CONFIG_HOME"] = home
  return env
}

/**
 * Puts one parent variable back after the filter test.
 */
function restoreEnv(key: string, value: string | undefined): void {
  if (value === undefined) delete process.env[key]
  else process.env[key] = value
}
