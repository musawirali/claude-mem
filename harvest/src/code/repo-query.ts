import { Context, Effect, Exit, Layer, Schema } from "effect"
import { readOnlyRefusal } from "../github/read-only-guard.ts"
import { classifyResponse } from "../github/classify-response.ts"
import { splitHttpMessage } from "../github/split-http-message.ts"
import { codeFailure, type CodeError } from "./code-error.ts"
import { GIT_TIMEOUT_MS } from "./constants.ts"
import { isBranch } from "./git-url.ts"
import { processFailure, runProcess, type ProcessText } from "./run-process.ts"
import { listingFromGh, type TreeListing } from "./tree-body.ts"

/** GitHub reads the scope map uses when the bare clone is not there yet. */
export class RepoQuery extends Context.Service<
  RepoQuery,
  {
    readonly branch: (owner: string, repo: string) => Effect.Effect<string, CodeError>
    readonly tree: (owner: string, repo: string, branch: string) => Effect.Effect<TreeListing, CodeError>
    readonly rootFile: (
      owner: string,
      repo: string,
      branch: string,
      file: string,
    ) => Effect.Effect<string | undefined, CodeError>
  }
>()("harvest/RepoQuery") {}

const BranchBody = Schema.Struct({ default_branch: Schema.String })

/** Live queries. One GET each, through the read-only guard, with no retry. */
export const RepoQueryLive = Layer.succeed(RepoQuery, {
  branch: (owner, repo) => branchOf(owner, repo),
  tree: (owner, repo, branch) => treeOf(owner, repo, branch),
  rootFile: (owner, repo, branch, file) => rootOf(owner, repo, branch, file),
})

/**
 * `default_branch` from the repository object.
 */
function branchOf(owner: string, repo: string): Effect.Effect<string, CodeError> {
  return ghGet([`repos/${owner}/${repo}`]).pipe(Effect.flatMap(branchName))
}

/**
 * The recursive tree of `branch`.
 */
function treeOf(owner: string, repo: string, branch: string): Effect.Effect<TreeListing, CodeError> {
  return ghGet([`repos/${owner}/${repo}/git/trees/${branch}?recursive=1`]).pipe(Effect.flatMap(listingFromGh))
}

/**
 * A root file as raw text, or undefined when GitHub has no such file.
 */
function rootOf(owner: string, repo: string, branch: string, file: string): Effect.Effect<string | undefined, CodeError> {
  const endpoint = `repos/${owner}/${repo}/contents/${file}?ref=${encodeURIComponent(branch)}`
  const headers = ["-H", "Accept: application/vnd.github.raw"]
  return ghCall([endpoint, ...headers]).pipe(Effect.flatMap(rootText))
}

/**
 * One guarded `gh api --include` GET. A non-zero exit fails.
 */
function ghGet(rest: readonly string[]): Effect.Effect<string, CodeError> {
  return ghCall(rest).pipe(Effect.flatMap(ghText))
}

/**
 * One guarded `gh api --include` GET, including a non-zero exit.
 */
function ghCall(rest: readonly string[]): Effect.Effect<ProcessText, CodeError> {
  const args = ["api", "--include", "-X", "GET", ...rest]
  const refused = readOnlyRefusal(args)
  if (refused !== null) return Effect.fail(codeFailure(refused))
  return Effect.tryPromise({
    try: () => runProcess("gh", args, childEnv(process.env), GIT_TIMEOUT_MS),
    catch: (error) => processFailure("gh", error),
  })
}

/**
 * stdout of a `gh` process that exited 0.
 */
function ghText(result: ProcessText): Effect.Effect<string, CodeError> {
  if (result.exitCode === 0) return Effect.succeed(result.stdout)
  return Effect.fail(codeFailure(ghMessage(result)))
}

/**
 * The one-line text of a failed `gh` process.
 */
function ghMessage(result: ProcessText): string {
  const text = result.stderr.trim().length > 0 ? result.stderr : result.stdout
  return text.length > 0 ? text : "gh failed"
}

/**
 * The default branch when the body names a safe one.
 */
function branchName(stdout: string): Effect.Effect<string, CodeError> {
  const body = jsonBody(stdout)
  if (body === undefined) return Effect.fail(codeFailure("repository response is not valid"))
  const decoded = Schema.decodeUnknownExit(BranchBody)(body)
  if (Exit.isFailure(decoded) || !isBranch(decoded.value.default_branch)) {
    return Effect.fail(codeFailure("default branch is not a safe name"))
  }
  return Effect.succeed(decoded.value.default_branch)
}

/**
 * Raw file text, or undefined on 404, whatever exit code `gh` used.
 * Any other status is a code error.
 */
function rootText(result: ProcessText): Effect.Effect<string | undefined, CodeError> {
  const message = splitHttpMessage(result.stdout)
  if (message !== null && message.status === 404) return Effect.succeed(undefined)
  if (result.exitCode !== 0) return Effect.fail(codeFailure(ghMessage(result)))
  if (message === null) return Effect.fail(codeFailure("gh response has no headers"))
  const classified = classifyResponse(message, "", Date.now())
  if (classified._tag !== "Ok") return Effect.fail(codeFailure(classified.message))
  return Effect.succeed(classified.body)
}

/**
 * The JSON body of one included response, or undefined.
 */
function jsonBody(stdout: string): unknown {
  const message = splitHttpMessage(stdout)
  if (message === null) return undefined
  const result = classifyResponse(message, "", Date.now())
  if (result._tag !== "Ok") return undefined
  return parseJson(result.body)
}

/**
 * JSON.parse at the decode boundary.
 */
function parseJson(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text)
    return value
  } catch {
    return undefined
  }
}

/**
 * A copy of the parent environment. `gh` needs `HOME` and the token.
 */
function childEnv(parent: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(parent)) {
    if (typeof value === "string") env[key] = value
  }
  return env
}
