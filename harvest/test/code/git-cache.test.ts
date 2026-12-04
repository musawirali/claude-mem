import { execFileSync } from "node:child_process"
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "bun:test"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect, FileSystem, Layer } from "effect"
import { codeLayout, worktreePath } from "../../src/code/code-layout.ts"
import { GIT_PATH_REFUSED, HEAD_NOT_READY } from "../../src/code/constants.ts"
import { fetchHead } from "../../src/code/fetch-head.ts"
import { type FileProtocol } from "../../src/code/file-protocol.ts"
import { pruneWorktrees } from "../../src/code/prune-worktrees.ts"
import { deleteWorktree } from "../../src/code/remove-worktree.ts"
import { syncWorktree, type SyncRequest } from "../../src/code/sync-worktree.ts"
import type { GitRun } from "../../src/code/spawn-git.ts"
import { VaultLogger } from "../../src/log/vault-logger.ts"

const fileProtocol: FileProtocol = "always"

/**
 * Environment for the fixture commits. Not the git child the cache starts.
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
 * One git command for the fixture, not for the cache.
 */
function git(args: readonly string[], cwd?: string): string {
  return execFileSync("git", [...args], { cwd, encoding: "utf8", env: gitEnv() }).trim()
}

/**
 * A bare remote with two commits. `refs/pull/1/head` names the second.
 */
function remoteWithCommits(root: string, template?: string): { readonly remote: string; readonly first: string; readonly second: string } {
  const remote = join(root, "remote.git")
  const seed = join(root, "seed")
  const init = template === undefined ? ["init", "--bare", remote] : ["init", "--bare", "--template", template, remote]
  git(init)
  git(["init", seed])
  writeFileSync(join(seed, "README.md"), "one\n")
  git(["add", "README.md"], seed)
  git(["commit", "-m", "one"], seed)
  const first = git(["rev-parse", "HEAD"], seed)
  git(["remote", "add", "origin", remote], seed)
  git(["push", "origin", "HEAD:refs/heads/main"], seed)
  git(["push", "origin", "HEAD:refs/pull/1/head"], seed)
  writeFileSync(join(seed, "README.md"), "two\n")
  git(["commit", "-am", "two"], seed)
  const second = git(["rev-parse", "HEAD"], seed)
  git(["push", "origin", "HEAD:refs/pull/1/head"], seed)
  return { remote, first, second }
}

/**
 * A sync request aimed at a local file remote.
 */
function request(state: string, remote: string, sha: string, maxWorktrees = 3, idleDays = 7): SyncRequest {
  const layout = codeLayout(state, "Example-Org", "Example-Repo")
  if (layout === null) throw new Error("layout")
  return {
    cacheRoot: layout.cacheRoot,
    bare: layout.bare,
    repoDir: layout.repoDir,
    worktree: worktreePath(layout.repoDir, 1, sha),
    lockDir: layout.lockDir,
    lastFetch: layout.lastFetch,
    number: 1,
    headSha: sha,
    remoteUrl: `file://${remote}`,
    fileProtocol,
    idleDays,
    maxWorktrees,
    attempts: 1,
    waitMs: 0,
  }
}

/**
 * Runs an effect with a recording logger.
 */
function run<A>(effect: Effect.Effect<A, { readonly message: string }, FileSystem.FileSystem | VaultLogger>, lines: string[]): Promise<A> {
  const logger = Layer.succeed(VaultLogger, { log: (message) => Effect.sync(() => { lines.push(message) }) })
  return Effect.runPromise(effect.pipe(Effect.provide(Layer.mergeAll(nodeServices, logger))))
}

describe("code cache git", () => {
  test("clones once, then only fetches, and a new head is a new worktree", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-git-"))
    const { remote, first, second } = remoteWithCommits(root)
    const state = join(root, "state")
    const lines: string[] = []
    const layout = codeLayout(state, "Example-Org", "Example-Repo")
    if (layout === null) throw new Error("layout")
    try {
      const firstTree = await run(syncWorktree(request(state, remote, first)), lines)
      expect(git(["-C", firstTree.worktree, "rev-parse", "HEAD"])).toBe(first)
      writeFileSync(join(layout.bare, "MARKER"), "keep\n")
      const again = lines.length
      const same = await run(syncWorktree(request(state, remote, first)), lines)
      expect(same.worktree).toBe(firstTree.worktree)
      expect(readFileSync(join(layout.bare, "MARKER"), "utf8")).toBe("keep\n")
      const secondLog = lines.slice(again)
      expect(secondLog.some((line) => line === "code git clone")).toBe(false)
      expect(secondLog.some((line) => line === "code git fetch")).toBe(true)
      const moved = await run(syncWorktree(request(state, remote, second)), lines)
      expect(moved.worktree).not.toBe(firstTree.worktree)
      expect(existsSync(firstTree.worktree)).toBe(true)
      expect(git(["-C", moved.worktree, "rev-parse", "HEAD"])).toBe(second)
      expect(existsSync(`${moved.worktree}.ready`)).toBe(true)
      expect(layout.bare.includes("/example-org/example-repo.git")).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("a hook in the remote template and in the bare clone does not run", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-hook-"))
    const sentinel = join(root, "sentinel")
    const template = join(root, "template")
    installHook(template, sentinel)
    const { remote, first, second } = remoteWithCommits(root, template)
    const state = join(root, "state")
    const lines: string[] = []
    const layout = codeLayout(state, "example-org", "example-repo")
    if (layout === null) throw new Error("layout")
    try {
      await run(syncWorktree(request(state, remote, first)), lines)
      expect(existsSync(sentinel)).toBe(false)
      installHook(layout.bare, sentinel)
      const tree = await run(syncWorktree(request(state, remote, second)), lines)
      expect(existsSync(sentinel)).toBe(false)
      git(["-C", tree.worktree, "-c", `core.hooksPath=${join(layout.bare, "hooks")}`, "checkout", "--detach", "--force", first])
      expect(readFileSync(sentinel, "utf8")).toContain("post-checkout")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("prunes by age and by count, and keeps a worktree used in the last two hours", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-prune-"))
    const { remote, first, second } = remoteWithCommits(root)
      const third = extraCommit(root, second)
    const state = join(root, "state")
    const lines: string[] = []
    const layout = codeLayout(state, "example-org", "example-repo")
    if (layout === null) throw new Error("layout")
    try {
      const kept = await run(syncWorktree(request(state, remote, first, 1)), lines)
      const old = await run(syncWorktree(request(state, remote, second, 3)), lines)
      const older = await run(syncWorktree(request(state, remote, third, 3)), lines)
      const recent = new Date()
      const hours = new Date(Date.now() - 3 * 60 * 60 * 1000)
      utimesSync(kept.worktree, recent, recent)
      utimesSync(old.worktree, hours, hours)
      utimesSync(older.worktree, new Date(hours.getTime() - 1000), new Date(hours.getTime() - 1000))
      await run(pruneWorktrees(layout.bare, layout.repoDir, { cacheRoot: layout.cacheRoot, fileProtocol }, 7, 1, Date.now()), lines)
      expect(existsSync(kept.worktree)).toBe(true)
      expect(existsSync(old.worktree)).toBe(false)
      expect(existsSync(older.worktree)).toBe(false)
      const aged = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000)
      utimesSync(kept.worktree, aged, aged)
      await run(pruneWorktrees(layout.bare, layout.repoDir, { cacheRoot: layout.cacheRoot, fileProtocol }, 7, 3, Date.now()), lines)
      expect(existsSync(kept.worktree)).toBe(false)
      expect(() => git(["-C", layout.bare, "rev-parse", "--verify", "refs/vault/pr/1"])).toThrow()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("a head that is not in the fetch is reported after one retry", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-miss-"))
    const cache = join(root, "code")
    const bare = join(cache, "example-org", "example-repo.git")
    mkdirSync(bare, { recursive: true })
    const sha = "0123456789abcdef0123456789abcdef01234567"
    const calls = { fetch: 0, cat: 0 }
    const git: GitRun = {
      run: (args) => Effect.sync(() => {
        const text = args.join(" ")
        if (text.includes(" fetch ")) calls.fetch += 1
        if (text.includes("cat-file")) calls.cat += 1
        return { stdout: "", stderr: "", exitCode: text.includes("cat-file") ? 1 : 0 }
      }),
    }
    const lines: string[] = []
    try {
      const started = Date.now()
      const error = await Effect.runPromise(fetchHead(bare, join(cache, "example-repo.last-fetch"), 1, sha, {
        cacheRoot: cache,
        fileProtocol,
      }, git).pipe(Effect.match({
        onFailure: (failure) => failure.message,
        onSuccess: () => "ok",
      }), Effect.provide(Layer.mergeAll(nodeServices, Layer.succeed(VaultLogger, { log: (message) => Effect.sync(() => { lines.push(message) }) })))))
      expect(error).toBe(HEAD_NOT_READY)
      expect(calls.fetch).toBe(2)
      expect(calls.cat).toBe(2)
      expect(Date.now() - started).toBeGreaterThanOrEqual(5_000)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }, 20_000)

  test("a partial worktree without .ready is removed and added again", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-partial-"))
    const { remote, first } = remoteWithCommits(root)
    const state = join(root, "state")
    const lines: string[] = []
    try {
      const tree = await run(syncWorktree(request(state, remote, first)), lines)
      rmSync(`${tree.worktree}.ready`)
      writeFileSync(join(tree.worktree, "README.md"), "partial\n")
      const again = await run(syncWorktree(request(state, remote, first)), lines)
      expect(again.worktree).toBe(tree.worktree)
      expect(readFileSync(join(again.worktree, "README.md"), "utf8")).toBe("one\n")
      expect(existsSync(`${again.worktree}.ready`)).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("a committed symlink to an outside file checks out as the target path", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-link-"))
    const outside = join(root, "outside.txt")
    const { remote, sha } = remoteWithLink(root, outside)
    const state = join(root, "state")
    const lines: string[] = []
    try {
      const tree = await run(syncWorktree(request(state, remote, sha)), lines)
      const link = join(tree.worktree, "link.txt")
      const stat = lstatSync(link)
      expect(stat.isSymbolicLink()).toBe(false)
      expect(stat.isFile()).toBe(true)
      expect(readFileSync(link, "utf8").replace(/\n$/u, "")).toBe(outside)
      expect(readFileSync(link, "utf8").includes("secret")).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("brief, prune, then brief the same PR and SHA again", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-rebrief-"))
    const { remote, first } = remoteWithCommits(root)
    const state = join(root, "state")
    const lines: string[] = []
    const layout = codeLayout(state, "example-org", "example-repo")
    if (layout === null) throw new Error("layout")
    try {
      const tree = await run(syncWorktree(request(state, remote, first)), lines)
      const aged = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000)
      utimesSync(tree.worktree, aged, aged)
      await run(pruneWorktrees(layout.bare, layout.repoDir, { cacheRoot: layout.cacheRoot, fileProtocol }, 7, 3, Date.now()), lines)
      expect(existsSync(tree.worktree)).toBe(false)
      expect(existsSync(`${tree.worktree}.ready`)).toBe(false)
      const again = await run(syncWorktree(request(state, remote, first)), lines)
      expect(again.worktree).toBe(tree.worktree)
      expect(readFileSync(join(again.worktree, "README.md"), "utf8")).toBe("one\n")
      expect(existsSync(`${again.worktree}.ready`)).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("idle-days pruning keeps a worktree used in the last two hours", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-recent-"))
    const { remote, first, second } = remoteWithCommits(root)
    const state = join(root, "state")
    const lines: string[] = []
    const layout = codeLayout(state, "example-org", "example-repo")
    if (layout === null) throw new Error("layout")
    try {
      const fresh = await run(syncWorktree(request(state, remote, first)), lines)
      const aged = await run(syncWorktree(request(state, remote, second)), lines)
      const hours = new Date(Date.now() - 3 * 60 * 60 * 1000)
      utimesSync(aged.worktree, hours, hours)
      await run(pruneWorktrees(layout.bare, layout.repoDir, { cacheRoot: layout.cacheRoot, fileProtocol }, 0, 3, Date.now()), lines)
      expect(existsSync(fresh.worktree)).toBe(true)
      expect(existsSync(`${fresh.worktree}.ready`)).toBe(true)
      expect(existsSync(aged.worktree)).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("an orphan ready file is removed and the worktree is added again", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-orphan-ready-"))
    const { remote, first } = remoteWithCommits(root)
    const state = join(root, "state")
    const lines: string[] = []
    try {
      const tree = await run(syncWorktree(request(state, remote, first)), lines)
      rmSync(tree.worktree, { recursive: true, force: true })
      expect(existsSync(`${tree.worktree}.ready`)).toBe(true)
      const again = await run(syncWorktree(request(state, remote, first)), lines)
      expect(again.worktree).toBe(tree.worktree)
      expect(readFileSync(join(again.worktree, "README.md"), "utf8")).toBe("one\n")
      expect(existsSync(`${again.worktree}.ready`)).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("a failed worktree remove deletes an inside directory and its ready file", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-remove-fallback-"))
    const cache = join(root, "code")
    const repoDir = join(cache, "example-org", "example-repo")
    const bare = join(cache, "example-org", "example-repo.git")
    const dir = join(repoDir, "pr-1-abcdef0")
    const outsideRepo = join(root, "elsewhere", "repo")
    const outsideDir = join(outsideRepo, "pr-1-abcdef0")
    const aged = new Date(Date.now() - 3 * 60 * 60 * 1000)
    mkdirSync(dir, { recursive: true })
    mkdirSync(bare, { recursive: true })
    mkdirSync(outsideDir, { recursive: true })
    writeFileSync(`${dir}.ready`, "ready\n")
    writeFileSync(`${outsideDir}.ready`, "ready\n")
    utimesSync(dir, aged, aged)
    utimesSync(outsideDir, aged, aged)
    const git: GitRun = {
      run: (args) => Effect.sync(() => {
        const text = args.join(" ")
        if (text.includes("worktree remove")) return { stdout: "", stderr: "remove failed", exitCode: 1 }
        return { stdout: "", stderr: "", exitCode: 0 }
      }),
    }
    const lines: string[] = []
    const limits = { cacheRoot: cache, fileProtocol }
    try {
      await run(pruneWorktrees(bare, repoDir, limits, 0, 3, Date.now(), git), lines)
      expect(existsSync(dir)).toBe(false)
      expect(existsSync(`${dir}.ready`)).toBe(false)
      const refused = await run(pruneWorktrees(bare, outsideRepo, limits, 0, 3, Date.now(), git).pipe(
        Effect.match({ onFailure: (error) => error.message, onSuccess: () => "ok" }),
      ), lines)
      expect(refused).toBe(GIT_PATH_REFUSED)
      expect(existsSync(outsideDir)).toBe(true)
      expect(existsSync(`${outsideDir}.ready`)).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("a worktree reached through a symlink is not deleted when git refuses the path", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-symlink-remove-"))
    const cache = join(root, "code")
    const important = join(root, "important")
    const shop = join(cache, "acme", "shop")
    const bare = join(cache, "acme", "repo.git")
    const worktree = join(shop, "pr-1-abcdef0")
    mkdirSync(join(important, "pr-1-abcdef0"), { recursive: true })
    mkdirSync(join(cache, "acme"), { recursive: true })
    mkdirSync(bare)
    symlinkSync(important, shop)
    writeFileSync(join(important, "KEEP"), "stay\n")
    writeFileSync(join(worktree, "note.txt"), "keep\n")
    writeFileSync(`${worktree}.ready`, "ready\n")
    const lines: string[] = []
    try {
      const refused = await run(deleteWorktree(bare, worktree, { cacheRoot: cache, fileProtocol }).pipe(
        Effect.match({ onFailure: (error) => error.message, onSuccess: () => "ok" }),
      ), lines)
      expect(refused).toBe(GIT_PATH_REFUSED)
      expect(readFileSync(join(important, "KEEP"), "utf8")).toBe("stay\n")
      expect(readFileSync(join(worktree, "note.txt"), "utf8")).toBe("keep\n")
      expect(existsSync(`${worktree}.ready`)).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("a headless bare directory is removed before the clone is renamed", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-headless-"))
    const { remote, first } = remoteWithCommits(root)
    const state = join(root, "state")
    const lines: string[] = []
    const layout = codeLayout(state, "example-org", "example-repo")
    if (layout === null) throw new Error("layout")
    mkdirSync(layout.bare, { recursive: true })
    writeFileSync(join(layout.bare, "KEEP"), "stay\n")
    try {
      const tree = await run(syncWorktree(request(state, remote, first)), lines)
      expect(existsSync(join(layout.bare, "HEAD"))).toBe(true)
      expect(existsSync(join(layout.bare, "KEEP"))).toBe(false)
      expect(readFileSync(join(tree.worktree, "README.md"), "utf8")).toBe("one\n")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

/**
 * An executable post-checkout hook that records one line.
 */
function installHook(dir: string, sentinel: string): void {
  const hooks = join(dir, "hooks")
  mkdirSync(hooks, { recursive: true })
  const hook = join(hooks, "post-checkout")
  writeFileSync(hook, `#!/bin/sh\necho post-checkout >> ${JSON.stringify(sentinel)}\n`)
  chmodSync(hook, 0o755)
}

/**
 * A bare remote whose tree contains a symlink to `outside`.
 */
function remoteWithLink(root: string, outside: string): { readonly remote: string; readonly sha: string } {
  const remote = join(root, "remote.git")
  const seed = join(root, "seed")
  git(["init", "--bare", remote])
  git(["init", seed])
  writeFileSync(join(seed, "README.md"), "one\n")
  writeFileSync(outside, "secret\n")
  symlinkSync(outside, join(seed, "link.txt"))
  git(["add", "README.md", "link.txt"], seed)
  git(["commit", "-m", "one"], seed)
  const sha = git(["rev-parse", "HEAD"], seed)
  git(["remote", "add", "origin", remote], seed)
  git(["push", "origin", "HEAD:refs/heads/main"], seed)
  git(["push", "origin", "HEAD:refs/pull/1/head"], seed)
  return { remote, sha }
}

/**
 * A third commit on the remote, pushed to the pull-request ref.
 */
function extraCommit(root: string, parent: string): string {
  const seed = join(root, "seed")
  git(["checkout", "--detach", parent], seed)
  writeFileSync(join(seed, "README.md"), "three\n")
  git(["commit", "-am", "three"], seed)
  const sha = git(["rev-parse", "HEAD"], seed)
  git(["push", "origin", "HEAD:refs/pull/1/head"], seed)
  return sha
}
