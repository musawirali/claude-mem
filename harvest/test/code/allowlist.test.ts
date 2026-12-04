import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "bun:test"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect, Layer } from "effect"
import { gitConfigArgs } from "../../src/code/git-config.ts"
import { cloneArgs, fetchPullArgs, worktreeAddArgs } from "../../src/code/git-args.ts"
import {
  GIT_COMMAND_REFUSED,
  GIT_CONFIG_REFUSED,
  GIT_PATH_REFUSED,
  GIT_SHA_REFUSED,
  GIT_URL_REFUSED,
} from "../../src/code/constants.ts"
import { FILE_PROTOCOL_NEVER, type FileProtocol } from "../../src/code/file-protocol.ts"
import { gitChildEnv } from "../../src/code/git-env.ts"
import { gitRefusal } from "../../src/code/git-refusal.ts"
import { liveCodeRemote } from "../../src/code/code-remote.ts"
import { spawnGit, type GitRun } from "../../src/code/spawn-git.ts"
import { VaultLogger } from "../../src/log/vault-logger.ts"

const fileProtocol: FileProtocol = "always"
const URL = "https://github.com/example-org/example-repo.git"

/**
 * A git runner that counts starts.
 */
function counting(): { readonly calls: { count: number }; readonly git: GitRun } {
  const calls = { count: 0 }
  const git: GitRun = {
    run: () => Effect.sync(() => {
      calls.count += 1
      return { stdout: "", stderr: "", exitCode: 0 }
    }),
  }
  return { calls, git }
}

describe("git allowlist", () => {
  test("refuses push, config, a path outside the cache, and a file url from the live protocol", () => {
    const cache = "/tmp/code-cache"
    const limits = { cacheRoot: cache, fileProtocol: FILE_PROTOCOL_NEVER }
    const dest = join(cache, "example-org", "example-repo.git")
    expect(gitRefusal(cloneArgs(URL, dest, FILE_PROTOCOL_NEVER), limits)).toBeNull()
    expect(gitRefusal([...gitConfigArgs(FILE_PROTOCOL_NEVER), "-C", dest, "push", "origin", "main"], limits)).toBe(GIT_COMMAND_REFUSED)
    expect(gitRefusal([...gitConfigArgs(FILE_PROTOCOL_NEVER), "config", "user.name", "x"], limits)).toBe(GIT_COMMAND_REFUSED)
    expect(gitRefusal(cloneArgs(URL, "/tmp/elsewhere/repo.git", FILE_PROTOCOL_NEVER), limits)).toBe(GIT_PATH_REFUSED)
    expect(gitRefusal(cloneArgs(`file://${dest}`, dest, FILE_PROTOCOL_NEVER), limits)).toBe(GIT_URL_REFUSED)
    expect(gitRefusal(worktreeAddArgs(dest, join(cache, "wt"), "abc", FILE_PROTOCOL_NEVER), limits)).toBe(GIT_SHA_REFUSED)
    expect(gitRefusal([...gitConfigArgs(FILE_PROTOCOL_NEVER).slice(2), "clone", "--bare", "--filter=blob:none", "--", URL, dest], limits)).toBe(GIT_CONFIG_REFUSED)
  })

  test("a test protocol accepts a file url and the live layer never does", () => {
    const cache = "/tmp/code-cache"
    const dest = join(cache, "example-org", "example-repo.git")
    const fileUrl = `file://${dest}`
    expect(gitRefusal(cloneArgs(fileUrl, dest, fileProtocol), { cacheRoot: cache, fileProtocol })).toBeNull()
    const poisoned = liveCodeRemote({
      VAULT_CODE_FILE_PROTOCOL: fileProtocol,
      PROTOCOL_FILE_ALLOW: fileProtocol,
      GH_HOST: "github.com",
    })
    expect(poisoned.fileProtocol).toBe("never")
    const args = gitConfigArgs(poisoned.fileProtocol).join("\n")
    expect(args.includes("protocol.file.allow=never")).toBe(true)
    expect(args.includes("=always")).toBe(false)
    expect(liveCodeRemote({ GH_HOST: "not a host" }).urlFor("example-org", "example-repo")).toBe("")
  })

  test("the live layer is the only protocol value in src/code, on the type line", () => {
    const root = join(import.meta.dir, "../../src/code")
    const hits: string[] = []
    for (const file of walk(root)) {
      const lines = read(file)
      for (const line of lines) {
        if (line.includes("always")) hits.push(`${file}:${line.trim()}`)
      }
    }
    expect(hits.length).toBe(1)
    expect(hits[0]?.includes("file-protocol.ts")).toBe(true)
    expect(hits[0]?.includes('FileProtocol = "never" | "always"')).toBe(true)
  })

  test("a refusal does not start git, and a symlink out of the cache does not either", async () => {
    const root = mkdtempSync(join(tmpdir(), "code-allow-"))
    const cache = join(root, "code")
    const outside = join(root, "outside")
    mkdirSync(cache, { recursive: true })
    mkdirSync(outside, { recursive: true })
    symlinkSync(outside, join(cache, "escape"))
    const launched = counting()
    const limits = { cacheRoot: cache, fileProtocol: FILE_PROTOCOL_NEVER }
    const logger = Layer.succeed(VaultLogger, { log: () => Effect.void })
    try {
      const pushed = await message(spawnGit([...gitConfigArgs(FILE_PROTOCOL_NEVER), "-C", cache, "push"], limits, launched.git).pipe(
        Effect.provide(Layer.mergeAll(nodeServices, logger)),
      ))
      expect(pushed).toBe(GIT_COMMAND_REFUSED)
      expect(launched.calls.count).toBe(0)
      const escaped = await message(spawnGit(cloneArgs(URL, join(cache, "escape", "repo.git"), FILE_PROTOCOL_NEVER), limits, launched.git).pipe(
        Effect.provide(Layer.mergeAll(nodeServices, logger)),
      ))
      expect(escaped).toBe(GIT_PATH_REFUSED)
      expect(launched.calls.count).toBe(0)
      const fetch = fetchPullArgs(join(cache, "repo.git"), 1, FILE_PROTOCOL_NEVER)
      expect(gitRefusal(fetch, limits)).toBeNull()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("the git child drops parent GIT_* and sets an empty global config", () => {
    const env = gitChildEnv({
      PATH: "/usr/bin",
      GIT_TEMPLATE_DIR: "/tmp/template",
      GIT_DIR: "/tmp/git",
      HTTPS_PROXY: "http://proxy.example:8080",
    })
    expect(env["GIT_TEMPLATE_DIR"]).toBeUndefined()
    expect(env["GIT_DIR"]).toBeUndefined()
    expect(env["GIT_CONFIG_NOSYSTEM"]).toBe("1")
    expect(env["GIT_CONFIG_GLOBAL"]).toBe("/dev/null")
    expect(env["GIT_TERMINAL_PROMPT"]).toBe("0")
    expect(env["HTTPS_PROXY"]).toBe("http://proxy.example:8080")
    expect(env["PATH"]).toBe("/usr/bin")
  })
})

/**
 * The error message, or "ok".
 */
function message(effect: Effect.Effect<unknown, { readonly message: string }>): Promise<string> {
  return Effect.runPromise(Effect.match(effect, {
    onFailure: (error) => error.message,
    onSuccess: () => "ok",
  }))
}

/**
 * TypeScript files under a directory.
 */
function walk(dir: string): readonly string[] {
  const found: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) found.push(...walk(full))
    else if (name.endsWith(".ts")) found.push(full)
  }
  return found
}

/**
 * Lines of a file.
 */
function read(file: string): readonly string[] {
  return readFileSync(file, "utf8").split("\n")
}
