import { describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect } from "effect"
import { GH_RESOLVED_ARGS, liveCwdGit, remoteUrlArgs, type CwdGitResult, type CwdGitRunner } from "../../src/identity/cwd-git.ts"
import { resolveCwdProjectKey } from "../../src/identity/cwd-remote.ts"

/**
 * A runner that records every argv and answers from a script.
 */
function scripted(answers: ReadonlyMap<string, CwdGitResult | null>): { readonly runner: CwdGitRunner; readonly seen: string[][] } {
  const seen: string[][] = []
  const runner: CwdGitRunner = {
    run(_cwd, args) {
      seen.push([...args])
      const key = args.join(" ")
      return Effect.succeed(answers.get(key) ?? null)
    },
  }
  return { runner, seen }
}

describe("context bare pull resolution", () => {
  test("an invalid gh-resolved remote falls through to origin", async () => {
    const origin = remoteUrlArgs("origin")
    const zeta = remoteUrlArgs("zeta")
    if (origin === null || zeta === null) throw new Error("safe names")
    const answers = new Map<string, CwdGitResult | null>([
      [GH_RESOLVED_ARGS.join(" "), { stdout: "remote.zeta.gh-resolved base\n", exitCode: 0 }],
      [zeta.join(" "), { stdout: "file:///tmp/zeta\n", exitCode: 0 }],
      [origin.join(" "), { stdout: "https://github.com/acme/shop.git\n", exitCode: 0 }],
    ])
    const { runner, seen } = scripted(answers)
    const key = await Effect.runPromise(resolveCwdProjectKey("/work/shop", runner))
    expect(seen[0]).toEqual([...GH_RESOLVED_ARGS])
    expect(key).toBe("acme/shop")
  })

  test("a slash in a gh-resolved name is kept, and later remotes are not read", async () => {
    const base = remoteUrlArgs("team/base")
    const origin = remoteUrlArgs("origin")
    expect(base).toEqual(["-c", "core.hooksPath=/dev/null", "remote", "get-url", "--", "team/base"])
    expect(remoteUrlArgs("_upstream")).not.toBeNull()
    expect(remoteUrlArgs("-origin")).toBeNull()
    expect(remoteUrlArgs("..")).toBeNull()
    expect(remoteUrlArgs("team/../base")).toBeNull()
    if (base === null || origin === null) throw new Error("safe names")
    const answers = new Map<string, CwdGitResult | null>([
      [GH_RESOLVED_ARGS.join(" "), { stdout: "remote.team/base.gh-resolved base\n", exitCode: 0 }],
      [base.join(" "), { stdout: "https://github.com/acme/shop.git\n", exitCode: 0 }],
      [origin.join(" "), { stdout: "https://github.com/fork/shop.git\n", exitCode: 0 }],
    ])
    const { runner, seen } = scripted(answers)
    const key = await Effect.runPromise(resolveCwdProjectKey("/work/shop", runner))
    expect(key).toBe("acme/shop")
    expect(seen).toEqual([[...GH_RESOLVED_ARGS], [...base]])
  })

  test("config stdout is ignored unless git exits 0", async () => {
    const origin = remoteUrlArgs("origin")
    if (origin === null) throw new Error("origin")
    const answers = new Map<string, CwdGitResult | null>([
      [GH_RESOLVED_ARGS.join(" "), { stdout: "remote.zeta.gh-resolved base\n", exitCode: 1 }],
      [origin.join(" "), { stdout: "https://github.com/acme/shop.git\n", exitCode: 0 }],
    ])
    const { runner, seen } = scripted(answers)
    const key = await Effect.runPromise(resolveCwdProjectKey("/work/shop", runner))
    expect(key).toBe("acme/shop")
    expect(seen).toEqual([[...GH_RESOLVED_ARGS], [...origin]])
  })

  test("live git prefers a gh-resolved remote, applies insteadOf, and ignores a directory that is not a repo", async () => {
    const root = mkdtempSync(join(tmpdir(), "cwd-git-"))
    const repo = join(root, "repo")
    const bare = join(root, "not-a-repo")
    const config = join(root, "gitconfig")
    mkdirSync(repo)
    mkdirSync(bare)
    writeFileSync(config, "[url \"https://github.com/acme/shop.git\"]\n\tinsteadOf = https://github.com/globex/shop.git\n")
    const previous = { global: process.env.GIT_CONFIG_GLOBAL, system: process.env.GIT_CONFIG_NOSYSTEM }
    process.env.GIT_CONFIG_GLOBAL = config
    process.env.GIT_CONFIG_NOSYSTEM = "1"
    try {
      git(repo, ["init", "-q"])
      git(repo, ["remote", "add", "origin", "https://github.com/fork/shop.git"])
      git(repo, ["remote", "add", "team/base", "https://github.com/globex/shop.git"])
      git(repo, ["config", "remote.team/base.gh-resolved", "base"])
      expect(await Effect.runPromise(resolveCwdProjectKey(repo, liveCwdGit))).toBe("acme/shop")
      expect(await Effect.runPromise(resolveCwdProjectKey(bare, liveCwdGit))).toBeNull()
    } finally {
      restoreEnv("GIT_CONFIG_GLOBAL", previous.global)
      restoreEnv("GIT_CONFIG_NOSYSTEM", previous.system)
      rmSync(root, { recursive: true, force: true })
    }
  })
})

/**
 * Runs git in `cwd` with the temp config already stored in the environment.
 */
function git(cwd: string, args: readonly string[]): void {
  const result = spawnSync("git", [...args], { cwd, encoding: "utf8" })
  if (result.status !== 0) throw new Error(result.stderr)
}

/**
 * Puts an environment variable back. An absent value is deleted.
 */
function restoreEnv(key: "GIT_CONFIG_GLOBAL" | "GIT_CONFIG_NOSYSTEM", value: string | undefined): void {
  if (value === undefined) delete process.env[key]
  else process.env[key] = value
}
