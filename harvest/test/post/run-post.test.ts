import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "bun:test"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect, FileSystem, Path } from "effect"
import { EXIT_BAD_ARGS, EXIT_GITHUB, EXIT_OWN_PR } from "../../src/constants.ts"
import { exitCodeFor, type HarvestError } from "../../src/errors/exit-code-for.ts"
import type { GhLogger } from "../../src/github/gh-call.ts"
import type { GhSpawner } from "../../src/github/run-gh.ts"
import { NO_REVIEW_SECTION, REVIEW_ALREADY_POSTED } from "../../src/post/constants.ts"
import { runPost } from "../../src/post/run-post.ts"
import type { PostResult } from "../../src/post/review-schema.ts"
import { scriptedGh, type ScriptedGh } from "./fake-gh.ts"

const PR = { owner: "example-org", repo: "example-repo", number: 12 }
const HEAD = "0123456789abcdef0123456789abcdef01234567"
const REVIEW_URL = "https://github.com/example-org/example-repo/pull/12#pullrequestreview-9"
const STDOUT = `{"url":"${REVIEW_URL}","id":9,"event":"COMMENT","headSha":"${HEAD}","inline":1,"inBody":2}\n`

const BRIEF = [
  "---",
  "title: \"Brief for PR #12\"",
  "type: pr-brief",
  "project: example-org/example-repo",
  "pr: 12",
  "---",
  "",
  "[[example-org--example-repo-pr-12]]",
  "",
  "## Brief 2026-12-01",
  "- [wrong] `src/a.ts:1`: old point",
  "",
  "## Review 2026-12-01",
  "- [summary] older",
  "- [post] `src/a.ts:1` (brief): stale",
  "- [posted] https://github.com/example-org/example-repo/pull/12#pullrequestreview-1",
  "",
  "## Review 2026-12-03",
  "- [summary] Looks fine",
  "- [post] `src/a.ts:2` (brief): keep the check",
  "- [post] `src/a.ts:99` (edited): outside the diff",
  "- [post] `bin.dat:1` (mine): binary file",
  "",
].join("\n")

/**
 * Writes one brief into a temp vault and returns both paths.
 */
function writeBrief(markdown: string | null): { readonly vault: string; readonly brief: string } {
  const vault = mkdtempSync(join(tmpdir(), "vault-post-"))
  const dir = join(vault, "20-Projects", "example-org", "example-repo", "reviews")
  mkdirSync(dir, { recursive: true })
  const brief = join(dir, "example-org--example-repo-pr-12-brief.md")
  if (markdown !== null) writeFileSync(brief, markdown)
  return { vault, brief }
}

/**
 * Runs post against the fake spawner.
 */
function execute(vault: string, event: string, spawner: GhSpawner): Effect.Effect<PostResult, HarvestError> {
  const logger: GhLogger = { log: () => Effect.void }
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    return yield* runPost({ pr: PR, event, vaultDir: vault, spawner, logger, fs, path })
  }).pipe(Effect.provide(nodeServices))
}

/**
 * The failure, so a test can read the exit code.
 */
function failure(effect: Effect.Effect<unknown, HarvestError>): Promise<HarvestError> {
  return Effect.runPromise(Effect.match(effect, {
    onFailure: (error) => error,
    onSuccess: () => {
      throw new Error("expected failure")
    },
  }))
}

/**
 * POST calls only. GETs are allowed before a refusal to post.
 */
function posts(fake: ScriptedGh): ScriptedGh["calls"] {
  return fake.calls.filter((call) => call.args.includes("POST"))
}

describe("post", () => {
  test("prints the review and sends inline comments separately from the body", async () => {
    const home = writeBrief(BRIEF)
    const before = readFileSync(home.brief)
    const fake = scriptedGh({ headSha: HEAD, reviewUrl: REVIEW_URL, reviewId: 9 })
    const result = await Effect.runPromise(execute(home.vault, "COMMENT", fake.spawner))
    const stdout = `${JSON.stringify(result)}\n`
    expect(stdout).toBe(STDOUT)
    expect(posts(fake)).toHaveLength(1)
    const sent = posts(fake)[0]
    if (sent === undefined) throw new Error("missing post")
    expect(JSON.parse(sent.stdin)).toEqual({
      commit_id: HEAD,
      event: "COMMENT",
      body: "Looks fine\n`src/a.ts:99`: outside the diff\n`bin.dat:1`: binary file",
      comments: [{ path: "src/a.ts", line: 2, side: "RIGHT", body: "keep the check" }],
    })
    expect(sent.args).toContain("--input")
    expect(sent.args).toContain("-")
    expect(sent.stdin.includes("keep the check")).toBe(true)
    expect(sent.args.join("\n").includes("keep the check")).toBe(false)
    expect(fake.calls.some((call) => call.args.some((arg) => arg.includes("page=1")))).toBe(true)
    expect(fake.calls.some((call) => call.args.some((arg) => arg.includes("page=2")))).toBe(true)
    expect(fake.calls.some((call) => call.args.some((arg) => arg.includes("page=3")))).toBe(false)
    expect(readFileSync(home.brief)).toEqual(before)
    expect(readdirSync(join(home.vault, "20-Projects", "example-org", "example-repo", "reviews"))).toEqual(["example-org--example-repo-pr-12-brief.md"])
  })

  test("an own pull request exits 6 and does not post", async () => {
    const home = writeBrief(BRIEF)
    const fake = scriptedGh({ author: "Ada" })
    const error = await failure(execute(home.vault, "COMMENT", fake.spawner))
    expect(error._tag).toBe("OwnPrError")
    expect(error.message).toBe("own PR example-org/example-repo#12")
    expect(exitCodeFor(error)).toBe(EXIT_OWN_PR)
    expect(posts(fake)).toHaveLength(0)
  })

  test("a failed POST runs once and passes GitHub's message through", async () => {
    const pending = "User can only have one pending review per pull request"
    const home = writeBrief(BRIEF)
    const unprocessable = scriptedGh({ postStatus: 422, postMessage: pending })
    const rejected = await failure(execute(home.vault, "COMMENT", unprocessable.spawner))
    expect(rejected._tag).toBe("GithubApiError")
    expect(rejected.message).toContain(pending)
    expect(exitCodeFor(rejected)).toBe(EXIT_GITHUB)
    expect(posts(unprocessable)).toHaveLength(1)
    const server = scriptedGh({ postStatus: 500, postMessage: "Server Error" })
    const failed = await failure(execute(home.vault, "REQUEST_CHANGES", server.spawner))
    expect(failed._tag).toBe("PostUnknownError")
    expect(failed.message).toBe("the review may have been posted; check the PR before trying again")
    expect(exitCodeFor(failed)).toBe(7)
    expect(posts(server)).toHaveLength(1)
  })

  test("refuses a missing brief, a posted section, and an empty COMMENT before any POST", async () => {
    const missing = scriptedGh()
    const absent = await failure(execute(writeBrief(null).vault, "COMMENT", missing.spawner))
    expect(absent.message).toBe(NO_REVIEW_SECTION)
    expect(exitCodeFor(absent)).toBe(EXIT_BAD_ARGS)
    expect(missing.calls).toHaveLength(0)
    const posted = scriptedGh()
    const again = await failure(execute(writeBrief("## Review 2026-12-03\n- [posted] https://github.com/example-org/example-repo/pull/12#pullrequestreview-2\n").vault, "APPROVE", posted.spawner))
    expect(again.message).toBe(REVIEW_ALREADY_POSTED)
    expect(posted.calls).toHaveLength(0)
    const empty = scriptedGh()
    const comment = await failure(execute(writeBrief("## Review 2026-12-03\n").vault, "COMMENT", empty.spawner))
    expect(comment.message).toBe("a COMMENT or REQUEST_CHANGES review needs a [summary] line")
    expect(empty.calls).toHaveLength(0)
    const changes = scriptedGh()
    const request = await failure(execute(writeBrief("## Review 2026-12-03\n").vault, "REQUEST_CHANGES", changes.spawner))
    expect(request.message).toBe("a COMMENT or REQUEST_CHANGES review needs a [summary] line")
    expect(changes.calls).toHaveLength(0)
  })

  test("an empty APPROVE posts one review with an empty body", async () => {
    const fake = scriptedGh({ headSha: HEAD, reviewUrl: REVIEW_URL, reviewId: 9 })
    const result = await Effect.runPromise(execute(writeBrief("## Review 2026-12-03\n").vault, "APPROVE", fake.spawner))
    expect(result.event).toBe("APPROVE")
    expect(result.inline).toBe(0)
    expect(result.inBody).toBe(0)
    expect(posts(fake)).toHaveLength(1)
    expect(JSON.parse(posts(fake)[0]?.stdin ?? "{}")).toEqual({
      commit_id: HEAD,
      event: "APPROVE",
      body: "",
      comments: [],
    })
  })

  test("comments without a summary never call GitHub", async () => {
    const markdown = "## Review 2026-12-03\n- [post] `src/a.ts:2` (brief): keep the check\n"
    const comment = scriptedGh()
    const refused = await failure(execute(writeBrief(markdown).vault, "COMMENT", comment.spawner))
    expect(refused.message).toBe("a COMMENT or REQUEST_CHANGES review needs a [summary] line")
    expect(exitCodeFor(refused)).toBe(EXIT_BAD_ARGS)
    expect(comment.calls).toHaveLength(0)
    const changes = scriptedGh()
    const request = await failure(execute(writeBrief(markdown).vault, "REQUEST_CHANGES", changes.spawner))
    expect(request.message).toBe("a COMMENT or REQUEST_CHANGES review needs a [summary] line")
    expect(changes.calls).toHaveLength(0)
  })

  test("a failed user lookup exits 4 and does not say the review may have been posted", async () => {
    const fake = scriptedGh({ userStatus: 404 })
    const error = await failure(execute(writeBrief(BRIEF).vault, "COMMENT", fake.spawner))
    expect(error._tag).toBe("GithubApiError")
    expect(exitCodeFor(error)).toBe(EXIT_GITHUB)
    expect(error.message).not.toContain("may have been posted")
    expect(posts(fake)).toHaveLength(0)
  })

  test("a 2xx review body that does not decode exits 7", async () => {
    const fake = scriptedGh({ postStatus: 201, postBody: "not-json" })
    const error = await failure(execute(writeBrief(BRIEF).vault, "COMMENT", fake.spawner))
    expect(error._tag).toBe("PostUnknownError")
    expect(error.message).toBe("the review may have been posted; check the PR before trying again")
    expect(exitCodeFor(error)).toBe(7)
    expect(posts(fake)).toHaveLength(1)
  })

  test("after the POST, auth words in a 5xx or a dropped connection still exit 7", async () => {
    const auth = "upstream authentication required"
    const gateway = scriptedGh({ postStatus: 502, postMessage: auth })
    const bad = await failure(execute(writeBrief(BRIEF).vault, "COMMENT", gateway.spawner))
    expect(bad._tag).toBe("PostUnknownError")
    expect(exitCodeFor(bad)).toBe(7)
    expect(posts(gateway)).toHaveLength(1)
    const proxy = scriptedGh({ postHttp: false, postDropText: "error: proxy said authentication required" })
    const dropped = await failure(execute(writeBrief(BRIEF).vault, "COMMENT", proxy.spawner))
    expect(dropped._tag).toBe("PostUnknownError")
    expect(exitCodeFor(dropped)).toBe(7)
    expect(posts(proxy)).toHaveLength(1)
  })

  test("a 401 answer to the POST exits 4 with GitHub's message", async () => {
    const fake = scriptedGh({ postStatus: 401, postMessage: "Bad credentials" })
    const error = await failure(execute(writeBrief(BRIEF).vault, "COMMENT", fake.spawner))
    expect(error._tag).toBe("GithubApiError")
    expect(error.message).toContain("Bad credentials")
    expect(exitCodeFor(error)).toBe(EXIT_GITHUB)
    expect(posts(fake)).toHaveLength(1)
  })

  test("a dropped connection after the POST exits 7", async () => {
    const fake = scriptedGh({ postHttp: false })
    const error = await failure(execute(writeBrief(BRIEF).vault, "COMMENT", fake.spawner))
    expect(error._tag).toBe("PostUnknownError")
    expect(error.message).toBe("the review may have been posted; check the PR before trying again")
    expect(exitCodeFor(error)).toBe(7)
    expect(posts(fake)).toHaveLength(1)
  })

  test("a 200 whose body says not logged in still posts once", async () => {
    const note = "not logged in"
    const fake = scriptedGh({
      userBody: `{"login":"ada","bio":"${note}"}`,
      postBody: JSON.stringify({ id: 9, html_url: REVIEW_URL, state: note }),
    })
    const result = await Effect.runPromise(execute(writeBrief(BRIEF).vault, "COMMENT", fake.spawner))
    expect(result.url).toBe(REVIEW_URL)
    expect(posts(fake)).toHaveLength(1)
  })
})
