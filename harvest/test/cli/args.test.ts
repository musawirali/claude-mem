import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { parseArgs } from "../../src/cli/parse-args.ts"
import { resolveSince } from "../../src/cli/resolve-since.ts"
import { EXIT_BAD_ARGS } from "../../src/constants.ts"
import { exitCodeFor } from "../../src/errors/exit-code-for.ts"

const NOW = Date.parse("2026-12-03T00:00:00Z")

/**
 * Runs an effect and returns the failure tag, or "ok".
 */
function tagOf(effect: Effect.Effect<unknown, { readonly _tag: string }>): Promise<string> {
  return Effect.runPromise(Effect.match(effect, {
    onFailure: (error) => error._tag,
    onSuccess: () => "ok",
  }))
}

/**
 * The process exit code of a failed parse, or 0 when it succeeds.
 */
function codeOf(effect: Effect.Effect<unknown, Parameters<typeof exitCodeFor>[0]>): Promise<number> {
  return Effect.runPromise(Effect.match(effect, {
    onFailure: (error) => exitCodeFor(error),
    onSuccess: () => 0,
  }))
}

describe("arguments", () => {
  test("--since wins over --days and the state file", async () => {
    const args = await Effect.runPromise(parseArgs(["--vault", "/v", "--state", "/s", "--since", "2026-01-02", "--days", "3"]))
    if (args.command._tag !== "sync") throw new Error("expected sync")
    const since = await Effect.runPromise(resolveSince({
      sinceFlag: args.command.since,
      daysFlag: args.command.days,
      lastSyncedAt: "2020-01-01T00:00:00Z",
      nowMs: NOW,
    }))
    expect(since).toBe("2026-01-02T00:00:00Z")
  })

  test("--days 0 starts the window now", async () => {
    const args = await Effect.runPromise(parseArgs(["--days", "0"]))
    if (args.command._tag !== "sync") throw new Error("expected sync")
    const since = await Effect.runPromise(resolveSince({
      sinceFlag: undefined,
      daysFlag: args.command.days,
      lastSyncedAt: "2020-01-01T00:00:00Z",
      nowMs: NOW,
    }))
    expect(args.command.days).toBe(0)
    expect(since).toBe("2026-12-03T00:00:00Z")
  })

  test("--days wins over the state file", async () => {
    const since = await Effect.runPromise(resolveSince({
      sinceFlag: undefined,
      daysFlag: 30,
      lastSyncedAt: "2020-01-01T00:00:00Z",
      nowMs: NOW,
    }))
    expect(since).toBe("2026-11-03T00:00:00Z")
  })

  test("uses the state file when neither flag is set", async () => {
    const since = await Effect.runPromise(resolveSince({
      sinceFlag: undefined,
      daysFlag: undefined,
      lastSyncedAt: "2026-11-01T05:06:07Z",
      nowMs: NOW,
    }))
    expect(since).toBe("2026-11-01T04:51:07Z")
  })

  test("falls back to 90 days when the state file has no readable timestamp", async () => {
    const missing = await Effect.runPromise(resolveSince({
      sinceFlag: undefined,
      daysFlag: undefined,
      lastSyncedAt: undefined,
      nowMs: NOW,
    }))
    const unreadable = await Effect.runPromise(resolveSince({
      sinceFlag: undefined,
      daysFlag: undefined,
      lastSyncedAt: "not-a-date",
      nowMs: NOW,
    }))
    expect(missing).toBe("2026-09-04T00:00:00Z")
    expect(unreadable).toBe("2026-09-04T00:00:00Z")
  })

  test("a pull request URL on another host is exit 2", async () => {
    const env = { GH_HOST: "github.example.com" }
    const foreign = "https://github.com/example-org/example-repo/pull/4"
    const ours = "https://github.example.com/example-org/example-repo/pull/4"
    expect(await codeOf(parseArgs(["context", "--pr", foreign], env))).toBe(EXIT_BAD_ARGS)
    const args = await Effect.runPromise(parseArgs(["context", "--pr", ours], env))
    expect(args.command._tag).toBe("context")
    if (args.command._tag !== "context") return
    expect(args.command.pr).toEqual({ owner: "example-org", repo: "example-repo", number: 4 })
    const named = await Effect.runPromise(parseArgs(["--pr", "example-org/example-repo#4"], env))
    if (named.command._tag !== "sync") throw new Error("expected sync")
    expect(named.command.pr?.number).toBe(4)
  })

  test("context accepts a bare pull number and sync does not", async () => {
    const args = await Effect.runPromise(parseArgs(["context", "--pr", "12"]))
    if (args.command._tag !== "context") throw new Error("expected context")
    expect(args.command.pr).toEqual({ _tag: "bare", number: 12 })
    expect(await tagOf(parseArgs(["--pr", "12"]))).toBe("BadArgumentsError")
    expect(await tagOf(parseArgs(["context", "--pr", "01"]))).toBe("BadArgumentsError")
  })

  test("rejects a bad date, a bad pull request, and a bad day count", async () => {
    expect(await tagOf(resolveSince({ sinceFlag: "yesterday", daysFlag: undefined, lastSyncedAt: undefined, nowMs: NOW }))).toBe("BadArgumentsError")
    expect(await tagOf(parseArgs(["--pr", "nope"]))).toBe("BadArgumentsError")
    expect(await codeOf(parseArgs(["--days", "-1"]))).toBe(EXIT_BAD_ARGS)
    expect(await codeOf(parseArgs(["--days", "x"]))).toBe(EXIT_BAD_ARGS)
  })

  test("vault, state, and org are optional and no subcommand means sync", async () => {
    const args = await Effect.runPromise(parseArgs([]))
    expect(args.vault).toBeUndefined()
    expect(args.state).toBeUndefined()
    expect(args.org).toBeUndefined()
    expect(args.command._tag).toBe("sync")
  })
})
