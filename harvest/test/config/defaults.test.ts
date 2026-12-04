import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "bun:test"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect } from "effect"
import { parseArgs } from "../../src/cli/parse-args.ts"
import type { ParsedArgs } from "../../src/cli/parse-args.ts"
import { harvestConfig } from "../../src/config/harvest-config.ts"
import { orgError } from "../../src/config/org-name.ts"
import { exitCodeFor } from "../../src/errors/exit-code-for.ts"
import { commenterQuery, directReviewQuery, reviewedQuery, teamReviewQuery } from "../../src/github/search-queries.ts"

const ARGS: ParsedArgs = {
  vault: undefined,
  state: undefined,
  org: undefined,
  command: { _tag: "context", pr: { owner: "example-org", repo: "example-repo", number: 1 } },
}

const HOME = { HOME: "/home/ada" }
const PATTERNS = "/patterns"
const DEFAULT_VAULT = "/home/ada/.claude/vault"

/**
 * Runs `harvestConfig` against the real filesystem.
 */
function run(args: ParsedArgs, env: Readonly<Record<string, string | undefined>>) {
  return harvestConfig(args, env, PATTERNS).pipe(Effect.provide(nodeServices))
}

/**
 * A temp state directory, removed when `check` finishes.
 */
async function withTempState(check: (state: string) => Promise<void>): Promise<void> {
  const state = mkdtempSync(join(tmpdir(), "harvest-config-"))
  try {
    await check(state)
  } finally {
    rmSync(state, { recursive: true, force: true })
  }
}

/**
 * Writes `config.json` in `state` and returns its path.
 */
function writeConfig(state: string, body: string): string {
  const file = join(state, "config.json")
  writeFileSync(file, body)
  return file
}

describe("config defaults", () => {
  test("a missing config.json keeps the defaults, and the other knobs stay env-only", async () => {
    await withTempState(async (state) => {
      const config = await Effect.runPromise(run({ ...ARGS, state }, { ...HOME, VAULT_LENS_BATCH: "7", VAULT_LENS_DROP_AFTER: "9" }))
      expect(config.vaultDir).toBe(DEFAULT_VAULT)
      expect(config.stateDir).toBe(state)
      expect(config.org).toBe("")
      expect([...config.ignoreLogins]).toEqual(["copilot-pull-request-reviewer"])
      expect(config.lensBatch).toBe(7)
      expect(config.lensBatchBytes).toBe(150000)
      expect(config.lensDropAfter).toBe(9)
      expect(config.codeIdleDays).toBe(7)
      expect(config.codeMaxWorktrees).toBe(3)
    })
    const expanded = await Effect.runPromise(run(ARGS, { ...HOME, VAULT_DIR: "~/vault" }))
    expect(expanded.vaultDir).toBe("/home/ada/vault")
    expect(expanded.stateDir).toBe("/home/ada/.claude/vault-state")
  })

  test("plugin option env vars are not settings", async () => {
    const config = await Effect.runPromise(run(ARGS, {
      ...HOME,
      CLAUDE_PLUGIN_OPTION_VAULT_DIR: "/plugin-vault",
      CLAUDE_PLUGIN_OPTION_GITHUB_ORG: "acme",
    }))
    expect(config.vaultDir).toBe(DEFAULT_VAULT)
    expect(config.org).toBe("")
  })

  test("flag beats env, which beats config.json, which beats the default", async () => {
    await withTempState(async (state) => {
      writeConfig(state, JSON.stringify({ vault_dir: "/vaults/saved", github_org: "saved" }))
      const fromConfig = await Effect.runPromise(run({ ...ARGS, state }, HOME))
      expect(fromConfig.vaultDir).toBe("/vaults/saved")
      expect(fromConfig.org).toBe("saved")
      const fromEnv = await Effect.runPromise(run({ ...ARGS, state }, {
        ...HOME,
        VAULT_DIR: "/vaults/env",
        VAULT_GITHUB_ORG: "envorg",
      }))
      expect(fromEnv.vaultDir).toBe("/vaults/env")
      expect(fromEnv.org).toBe("envorg")
      const fromFlag = await Effect.runPromise(run(
        { ...ARGS, state, vault: "/vaults/flag", org: "flagorg" },
        { ...HOME, VAULT_DIR: "/vaults/env", VAULT_GITHUB_ORG: "envorg" },
      ))
      expect(fromFlag.vaultDir).toBe("/vaults/flag")
      expect(fromFlag.org).toBe("flagorg")
      const emptyVault = await Effect.runPromise(run(
        { ...ARGS, state, vault: "" },
        { ...HOME, VAULT_DIR: "" },
      ))
      expect(emptyVault.vaultDir).toBe("/vaults/saved")
      const bare = await Effect.runPromise(run(ARGS, HOME))
      expect(bare.vaultDir).toBe(DEFAULT_VAULT)
      expect(bare.org).toBe("")
    })
  })

  test("config.json is read from VAULT_STATE_DIR when --state is unset", async () => {
    await withTempState(async (state) => {
      writeConfig(state, JSON.stringify({ vault_dir: "/vaults/saved", github_org: "acme" }))
      const config = await Effect.runPromise(run(ARGS, { ...HOME, VAULT_STATE_DIR: state }))
      expect(config.stateDir).toBe(state)
      expect(config.vaultDir).toBe("/vaults/saved")
      expect(config.org).toBe("acme")
    })
  })

  test("an explicit empty org beats config.json", async () => {
    await withTempState(async (state) => {
      writeConfig(state, JSON.stringify({ github_org: "acme", vault_dir: "/vaults/saved" }))
      const fromEnv = await Effect.runPromise(run({ ...ARGS, state }, { ...HOME, VAULT_GITHUB_ORG: "" }))
      expect(fromEnv.org).toBe("")
      expect(fromEnv.vaultDir).toBe("/vaults/saved")
      const fromFlag = await Effect.runPromise(run(
        { ...ARGS, state, org: "" },
        { ...HOME, VAULT_GITHUB_ORG: "acme" },
      ))
      expect(fromFlag.org).toBe("")
    })
  })

  test("an empty vault_dir in config.json falls back to the default", async () => {
    await withTempState(async (state) => {
      writeConfig(state, JSON.stringify({ vault_dir: "", github_org: "acme" }))
      const config = await Effect.runPromise(run({ ...ARGS, state }, HOME))
      expect(config.vaultDir).toBe(DEFAULT_VAULT)
      expect(config.org).toBe("acme")
    })
  })

  test("an empty github_org in config.json means every org", async () => {
    await withTempState(async (state) => {
      writeConfig(state, JSON.stringify({ vault_dir: "/vaults/saved", github_org: "" }))
      const config = await Effect.runPromise(run({ ...ARGS, state }, HOME))
      expect(config.vaultDir).toBe("/vaults/saved")
      expect(config.org).toBe("")
    })
  })

  test("a config.json object with no settings uses the defaults", async () => {
    await withTempState(async (state) => {
      writeConfig(state, "{}\n")
      const config = await Effect.runPromise(run({ ...ARGS, state }, HOME))
      expect(config.vaultDir).toBe(DEFAULT_VAULT)
      expect(config.org).toBe("")
    })
  })

  test("a leading ~ in config.json expands", async () => {
    await withTempState(async (state) => {
      writeConfig(state, JSON.stringify({ vault_dir: "~/notes" }))
      const config = await Effect.runPromise(run({ ...ARGS, state }, HOME))
      expect(config.vaultDir).toBe("/home/ada/notes")
    })
  })

  test("extra keys in config.json are ignored", async () => {
    await withTempState(async (state) => {
      writeConfig(state, JSON.stringify({ vault_dir: "/vaults/ada", github_org: "acme", theme: "ink", n: 1 }))
      const config = await Effect.runPromise(run({ ...ARGS, state }, HOME))
      expect(config.vaultDir).toBe("/vaults/ada")
      expect(config.org).toBe("acme")
    })
  })

  const invalidFiles: readonly { readonly label: string; readonly body: string }[] = [
    { label: "invalid JSON", body: "{" },
    { label: "an array", body: "[]" },
    { label: "null", body: "null" },
    { label: "a number", body: "42" },
    { label: "a non-string vault_dir", body: "{\"vault_dir\":1}" },
    { label: "a non-string github_org", body: "{\"github_org\":true}" },
  ]

  for (const item of invalidFiles) {
    test(`${item.label} in config.json exits 2 and names the file`, async () => {
      await withTempState(async (state) => {
        const file = writeConfig(state, item.body)
        const bad = await Effect.runPromise(Effect.flip(run({ ...ARGS, state }, HOME)))
        expect(bad._tag).toBe("BadArgumentsError")
        expect(exitCodeFor(bad)).toBe(2)
        expect(bad.message).toContain(file)
      })
    })
  }

  test("a github_org in config.json that is not an owner name exits 2", async () => {
    await withTempState(async (state) => {
      writeConfig(state, JSON.stringify({ github_org: "bad org" }))
      const bad = await Effect.runPromise(Effect.flip(run({ ...ARGS, state }, HOME)))
      expect(bad._tag).toBe("BadArgumentsError")
      expect(exitCodeFor(bad)).toBe(2)
      expect(bad.message).toContain("org must be a GitHub owner name")
    })
  })

  test("an empty org adds no search qualifier, and a bad org exits 2", async () => {
    expect(reviewedQuery("", "alice")).toBe("type:pr reviewed-by:alice -author:alice")
    expect(reviewedQuery("example-org", "alice")).toBe("org:example-org type:pr reviewed-by:alice -author:alice")
    expect(commenterQuery("", "alice")).toBe("type:pr commenter:alice -author:alice")
    expect(teamReviewQuery("", "bob")).toBe("is:open type:pr -is:draft review-requested:bob")
    expect(directReviewQuery("", "bob")).toBe("is:open type:pr -is:draft user-review-requested:bob")
    const args = await Effect.runPromise(parseArgs(["--org", ""]))
    expect(args.org).toBe("")
    await withTempState(async (state) => {
      writeConfig(state, JSON.stringify({ github_org: "acme" }))
      const cleared = await Effect.runPromise(run(
        { ...ARGS, state, org: "" },
        { ...HOME, VAULT_GITHUB_ORG: "example-org" },
      ))
      expect(cleared.org).toBe("")
    })
    const bad = await Effect.runPromise(Effect.flip(run({ ...ARGS, org: "bad org" }, HOME)))
    expect(bad._tag).toBe("BadArgumentsError")
    expect(exitCodeFor(bad)).toBe(2)
    expect(orgError("")).toBeNull()
    expect(orgError("example-org")).toBeNull()
    expect(orgError("-nope")).not.toBeNull()
    expect(orgError("a".repeat(40))).not.toBeNull()
  })
})
