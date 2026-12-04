import { Effect } from "effect"
import type { PrRef } from "../domain/pr-ref.ts"
import { BadArgumentsError } from "../errors/bad-arguments-error.ts"
import { EVENT_INVALID, EVENT_MISSING } from "../post/constants.ts"
import { isReviewEvent } from "../post/event.ts"
import type { ReviewEvent } from "../post/review-schema.ts"
import { parsePrRef } from "./parse-pr-ref.ts"
import { barePull, type BarePull } from "./bare-pull.ts"
import { USAGE } from "./usage.ts"

/** What the process should run, after the subcommand words are read. */
export type Command =
  | { readonly _tag: "sync"; readonly since: string | undefined; readonly days: number | undefined; readonly pr: PrRef | undefined }
  | { readonly _tag: "context"; readonly pr: PrRef | BarePull }
  | { readonly _tag: "queue" }
  | { readonly _tag: "lens-prepare"; readonly changed: string }
  | { readonly _tag: "lens-apply"; readonly batch: string }
  | { readonly _tag: "post"; readonly pr: PrRef; readonly event: string }

/** Flags shared by every subcommand. Missing ones stay undefined so config can fall back. */
export interface ParsedArgs {
  readonly command: Command
  readonly vault: string | undefined
  readonly state: string | undefined
  readonly org: string | undefined
}

const FLAGS = new Set(["--vault", "--state", "--org", "--since", "--days", "--pr", "--changed", "--batch", "--event"])

/**
 * Fails with the usage line.
 */
function bad(message: string): BadArgumentsError {
  return new BadArgumentsError({ message: `${message}\n${USAGE}` })
}

/**
 * Reads one flag value from `--flag value` or `--flag=value`.
 */
function takeValue(argv: readonly string[], index: number, inline: string | undefined, flag: string): { readonly value: string; readonly next: number } | BadArgumentsError {
  if (inline !== undefined) return { value: inline, next: index }
  const value = argv[index + 1]
  if (value === undefined || value.startsWith("--")) return bad(`missing value for ${flag}`)
  return { value, next: index + 1 }
}

/**
 * Parses `--days`. Zero is allowed. Negatives and blank values are not.
 */
function parseDays(value: string): number | BadArgumentsError {
  if (!/^\d+$/.test(value)) return bad("--days must be a non-negative integer")
  const days = Number(value)
  if (!Number.isSafeInteger(days)) return bad("--days must be a non-negative integer")
  return days
}

/**
 * Splits the command line into subcommand words and flags.
 */
function collect(argv: readonly string[]): Effect.Effect<{ readonly words: readonly string[]; readonly flags: ReadonlyMap<string, string> }, BadArgumentsError> {
  const words: string[] = []
  const flags = new Map<string, string>()
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (token === undefined) continue
    if (token === "--help" || token === "-h") return Effect.fail(bad("help"))
    if (!token.startsWith("--")) {
      words.push(token)
      continue
    }
    const read = readFlag(argv, index, token, flags)
    if (read instanceof BadArgumentsError) return Effect.fail(read)
    index = read
  }
  return Effect.succeed({ words, flags })
}

/**
 * `context` accepts `owner/repo#n`, a pull-request URL, or a bare number.
 */
function contextCommand(
  flags: ReadonlyMap<string, string>,
  env: Readonly<Record<string, string | undefined>>,
): Effect.Effect<Command, BadArgumentsError> {
  const raw = flags.get("--pr")
  if (raw === undefined || raw.length === 0) return Effect.fail(bad("missing --pr"))
  const bare = barePull(raw)
  if (bare !== null) return Effect.succeed({ _tag: "context", pr: bare })
  const pr = parsePrRef(raw, env)
  if (pr === null) return Effect.fail(bad("--pr must look like owner/repo#123, a pull request URL, or a pull request number"))
  return Effect.succeed({ _tag: "context", pr })
}

/**
 * Requires a pull-request flag and parses it. A bare number is not accepted.
 */
function requirePr(
  flags: ReadonlyMap<string, string>,
  env: Readonly<Record<string, string | undefined>>,
): Effect.Effect<PrRef, BadArgumentsError> {
  const raw = flags.get("--pr")
  if (raw === undefined || raw.length === 0) return Effect.fail(bad("missing --pr"))
  const pr = parsePrRef(raw, env)
  if (pr === null) return Effect.fail(bad("--pr must look like owner/repo#123 or a pull request URL"))
  return Effect.succeed(pr)
}

/**
 * Reads one flag and its value.
 */
function readFlag(
  argv: readonly string[],
  index: number,
  token: string,
  flags: Map<string, string>,
): number | BadArgumentsError {
  const equals = token.indexOf("=")
  const flag = equals >= 0 ? token.slice(0, equals) : token
  const inline = equals >= 0 ? token.slice(equals + 1) : undefined
  if (!FLAGS.has(flag)) return bad(`unknown flag ${flag}`)
  if (flags.has(flag)) return bad(`duplicate flag ${flag}`)
  const taken = takeValue(argv, index, inline, flag)
  if (taken instanceof BadArgumentsError) return taken
  flags.set(flag, taken.value)
  return taken.next
}

/**
 * Builds the sync command. `--pr` is optional. `--since` wins over `--days`.
 */
function syncCommand(
  flags: ReadonlyMap<string, string>,
  env: Readonly<Record<string, string | undefined>>,
): Effect.Effect<Command, BadArgumentsError> {
  const daysRaw = flags.get("--days")
  const days = daysRaw === undefined ? undefined : parseDays(daysRaw)
  if (days instanceof BadArgumentsError) return Effect.fail(days)
  const since = flags.get("--since")
  if (since !== undefined && since.length === 0) return Effect.fail(bad("--since must be an ISO-8601 date"))
  const prRaw = flags.get("--pr")
  const pr = prRaw === undefined ? undefined : parsePrRef(prRaw, env)
  if (pr === null) return Effect.fail(bad("--pr must look like owner/repo#123 or a pull request URL"))
  return Effect.succeed({ _tag: "sync", since, days, pr })
}

/**
 * `post` needs a pull request and one of the three review events.
 */
function postCommand(
  flags: ReadonlyMap<string, string>,
  env: Readonly<Record<string, string | undefined>>,
): Effect.Effect<Command, BadArgumentsError> {
  const event = flags.get("--event")
  if (event === undefined) return Effect.fail(bad(EVENT_MISSING))
  if (!isReviewEvent(event)) return Effect.fail(bad(EVENT_INVALID))
  return requirePr(flags, env).pipe(Effect.map((pr) => postShape(pr, event)))
}

/**
 * The post command. `event` is already one of the three review events.
 */
function postShape(pr: PrRef, event: ReviewEvent): Command {
  return { _tag: "post", pr, event }
}

/**
 * Turns the words into a command. No words means `sync`, which the hooks call.
 */
function commandFrom(
  words: readonly string[],
  flags: ReadonlyMap<string, string>,
  env: Readonly<Record<string, string | undefined>>,
): Effect.Effect<Command, BadArgumentsError> {
  const [first, second] = words
  if (first === undefined) return syncCommand(flags, env)
  if (first === "sync" && second === undefined) return syncCommand(flags, env)
  if (first === "context" && second === undefined) return contextCommand(flags, env)
  if (first === "queue" && second === undefined) return Effect.succeed({ _tag: "queue" })
  if (first === "post" && second === undefined) return postCommand(flags, env)
  if (first === "lens" && second === "prepare" && words.length === 2) {
    const changed = flags.get("--changed")
    if (changed === undefined || changed.length === 0) return Effect.fail(bad("missing --changed"))
    return Effect.succeed({ _tag: "lens-prepare", changed })
  }
  if (first === "lens" && second === "apply" && words.length === 2) {
    const batch = flags.get("--batch")
    if (batch === undefined || batch.length === 0) return Effect.fail(bad("missing --batch"))
    return Effect.succeed({ _tag: "lens-apply", batch })
  }
  return Effect.fail(bad(`unknown command ${(words).join(" ")}`))
}

/**
 * Parses the harvester command line. `--help` is rejected so stdout stays JSON on success.
 */
export function parseArgs(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>> = process.env,
): Effect.Effect<ParsedArgs, BadArgumentsError> {
  return Effect.gen(function* () {
    const collected = yield* collect(argv)
    const command = yield* commandFrom(collected.words, collected.flags, env)
    const vault = collected.flags.get("--vault")
    const state = collected.flags.get("--state")
    return { command, vault: vault === undefined || vault.length === 0 ? undefined : vault, state: state === undefined || state.length === 0 ? undefined : state, org: collected.flags.get("--org") }
  })
}
