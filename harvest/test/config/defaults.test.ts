import { describe, expect, test } from "bun:test"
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

describe("config defaults", () => {
  test("VAULT_* wins over the plugin option, which wins over the default, and ~ expands", async () => {
    const home = { HOME: "/home/ada" }
    const fromEnv = await Effect.runPromise(harvestConfig(ARGS, { ...home, VAULT_DIR: "~/vault", VAULT_LENS_BATCH: "7" }, "/patterns"))
    expect(fromEnv.vaultDir).toBe("/home/ada/vault")
    expect(fromEnv.stateDir).toBe("/home/ada/.claude/vault-state")
    expect(fromEnv.org).toBe("")
    expect([...fromEnv.ignoreLogins]).toEqual(["copilot-pull-request-reviewer"])
    expect(fromEnv.lensBatch).toBe(7)
    const fromPlugin = await Effect.runPromise(harvestConfig(ARGS, {
      ...home,
      CLAUDE_PLUGIN_OPTION_VAULT_DIR: "~/plugin-vault",
      CLAUDE_PLUGIN_OPTION_GITHUB_ORG: "example-org",
    }, "/patterns"))
    expect(fromPlugin.vaultDir).toBe("/home/ada/plugin-vault")
    expect(fromPlugin.org).toBe("example-org")
    expect(fromPlugin.lensBatchBytes).toBe(150000)
    expect(fromPlugin.lensDropAfter).toBe(4)
    const dropped = await Effect.runPromise(harvestConfig(ARGS, { ...home, VAULT_LENS_DROP_AFTER: "9" }, "/patterns"))
    expect(dropped.lensDropAfter).toBe(9)
  })

  test("an empty org adds no search qualifier, and a bad org exits 2", async () => {
    expect(reviewedQuery("", "alice")).toBe("type:pr reviewed-by:alice -author:alice")
    expect(reviewedQuery("example-org", "alice")).toBe("org:example-org type:pr reviewed-by:alice -author:alice")
    expect(commenterQuery("", "alice")).toBe("type:pr commenter:alice -author:alice")
    expect(teamReviewQuery("", "bob")).toBe("is:open type:pr -is:draft review-requested:bob")
    expect(directReviewQuery("", "bob")).toBe("is:open type:pr -is:draft user-review-requested:bob")
    const args = await Effect.runPromise(parseArgs(["--org", ""]))
    expect(args.org).toBe("")
    const cleared = await Effect.runPromise(harvestConfig(
      { ...ARGS, org: "" },
      { HOME: "/home/ada", VAULT_GITHUB_ORG: "example-org" },
      "/patterns",
    ))
    expect(cleared.org).toBe("")
    const emptyEnv = await Effect.runPromise(harvestConfig(ARGS, {
      HOME: "/home/ada",
      VAULT_GITHUB_ORG: "",
      CLAUDE_PLUGIN_OPTION_GITHUB_ORG: "example-org",
    }, "/patterns"))
    expect(emptyEnv.org).toBe("")
    const bad = await Effect.runPromise(Effect.flip(harvestConfig(
      { ...ARGS, org: "bad org" },
      { HOME: "/home/ada" },
      "/patterns",
    )))
    expect(bad._tag).toBe("BadArgumentsError")
    expect(exitCodeFor(bad)).toBe(2)
    expect(orgError("")).toBeNull()
    expect(orgError("example-org")).toBeNull()
    expect(orgError("-nope")).not.toBeNull()
    expect(orgError("a".repeat(40))).not.toBeNull()
  })
})
