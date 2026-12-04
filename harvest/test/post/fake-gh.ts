import { Effect, Scope } from "effect"
import type { GhSpawner } from "../../src/github/run-gh.ts"
import { PULL_FILES_PAGE_SIZE } from "../../src/post/constants.ts"
import { commandStdin, commandWords, ghHandle, httpBytes } from "../helpers/gh-handle.ts"

/** One recorded `gh` invocation. */
export interface SeenCall {
  readonly args: readonly string[]
  readonly stdin: string
}

/** Knobs for the scripted GitHub responses. */
export interface GhScript {
  readonly author: string
  readonly headSha: string
  readonly postStatus: number
  readonly postMessage: string
  readonly reviewId: number
  readonly reviewUrl: string
  readonly userStatus: number
  readonly userBody: string | null
  readonly postBody: string | null
  readonly postHttp: boolean
  readonly postDropText: string
}

/** A spawner plus the calls it recorded. */
export interface ScriptedGh {
  readonly spawner: GhSpawner
  readonly calls: SeenCall[]
}

const VIEWER = "ada"

/**
 * Default script: someone else's pull request, and a created review.
 */
export function defaultScript(overrides: Partial<GhScript> = {}): GhScript {
  return {
    author: "grace",
    headSha: "0123456789abcdef0123456789abcdef01234567",
    postStatus: 201,
    postMessage: "",
    reviewId: 9,
    reviewUrl: "https://github.com/example-org/example-repo/pull/12#pullrequestreview-9",
    userStatus: 200,
    userBody: null,
    postBody: null,
    postHttp: true,
    postDropText: "connection reset",
    ...overrides,
  }
}

/**
 * A fake `gh` that answers user, pull, file pages and one review POST.
 */
export function scriptedGh(overrides: Partial<GhScript> = {}): ScriptedGh {
  const script = defaultScript(overrides)
  const calls: SeenCall[] = []
  const spawner: GhSpawner = {
    spawn: (command) => Effect.gen(function* () {
      yield* Scope.Scope
      const args = commandWords(command)
      const stdin = yield* commandStdin(command)
      calls.push({ args, stdin })
      const reply = replyTo(args, script)
      return ghHandle(reply.bytes, reply.stderr, reply.code)
    }),
  }
  return { spawner, calls }
}

/**
 * The HTTP payload for one argv list.
 */
function replyTo(args: readonly string[], script: GhScript): { readonly bytes: Uint8Array; readonly stderr: string; readonly code: number } {
  if (args.includes("user")) return userReply(script)
  if (args.some((arg) => arg.includes("/files?"))) return ok(filePage(pageNumber(args)))
  if (args.some((arg) => arg.includes("/reviews"))) return reviewReply(script)
  if (args.some((arg) => arg.includes("/pulls/"))) return ok({ user: { login: script.author }, head: { sha: script.headSha } })
  return { bytes: httpBytes(404, "{\"message\":\"missing\"}"), stderr: "missing", code: 1 }
}

/**
 * The viewer. A non-200 status is a failure before any review POST.
 */
function userReply(script: GhScript): { readonly bytes: Uint8Array; readonly stderr: string; readonly code: number } {
  if (script.userStatus !== 200) {
    return { bytes: httpBytes(script.userStatus, "{\"message\":\"no such user\"}"), stderr: "no such user", code: 1 }
  }
  if (script.userBody !== null) return { bytes: httpBytes(200, script.userBody), stderr: "", code: 0 }
  return ok({ login: VIEWER })
}

/**
 * A 200 body.
 */
function ok(value: unknown): { readonly bytes: Uint8Array; readonly stderr: string; readonly code: number } {
  return { bytes: httpBytes(200, JSON.stringify(value)), stderr: "", code: 0 }
}

/**
 * The review POST. A non-2xx status is GitHub's message and is not retried by the caller.
 */
function reviewReply(script: GhScript): { readonly bytes: Uint8Array; readonly stderr: string; readonly code: number } {
  if (!script.postHttp) return { bytes: new TextEncoder().encode(script.postDropText), stderr: script.postDropText, code: 1 }
  if (script.postStatus >= 200 && script.postStatus < 300) {
    const body = script.postBody ?? JSON.stringify({ id: script.reviewId, html_url: script.reviewUrl, state: "COMMENTED" })
    return { bytes: httpBytes(script.postStatus, body), stderr: "", code: 0 }
  }
  const body = { message: script.postMessage }
  return { bytes: httpBytes(script.postStatus, JSON.stringify(body)), stderr: script.postMessage, code: 1 }
}

/**
 * Page 1 is a full page of fillers. Page 2 is the files the brief comments on.
 */
function filePage(page: number): readonly unknown[] {
  if (page === 1) return fillerPage()
  if (page !== 2) return []
  return [
    { filename: "src/a.ts", patch: "@@ -1,3 +1,3 @@\n alpha\n-beta\n+beta\n gamma\n" },
    { filename: "bin.dat" },
    { filename: "new.ts", previous_filename: "old.ts", patch: "@@ -1 +1 @@\n+next\n" },
    { filename: "deleted.ts", patch: "@@ -4,2 +4,0 @@\n-a\n-b\n" },
  ]
}

/**
 * A full page, so the client has to ask for page 2.
 */
function fillerPage(): readonly unknown[] {
  return Array.from({ length: PULL_FILES_PAGE_SIZE }, (_, index) => ({
    filename: `filler/f${index}.txt`,
    patch: "@@ -1 +1 @@\n+x\n",
  }))
}

/**
 * The `page` query on a files URL.
 */
function pageNumber(args: readonly string[]): number {
  const endpoint = args.find((arg) => arg.includes("/files?")) ?? ""
  const digits = /[?&]page=(\d+)/.exec(endpoint)?.[1]
  return digits === undefined ? 1 : Number(digits)
}
