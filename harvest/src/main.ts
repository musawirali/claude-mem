import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { runMain } from "@effect/platform-node/NodeRuntime"
import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Clock, Effect, Exit, FileSystem, Layer, Path, type Runtime } from "effect"
import { ChildProcessSpawner } from "effect/process"
import { nodeVersionSupported } from "./cli/node-version.ts"
import { isBarePull, type BarePull } from "./cli/bare-pull.ts"
import { parseArgs } from "./cli/parse-args.ts"
import { absolutePath } from "./config/absolute-path.ts"
import { harvestConfig, type HarvestConfig } from "./config/harvest-config.ts"
import { liveClock } from "./clock/live-clock.ts"
import { CodeRemote, CodeRemoteLive } from "./code/code-remote.ts"
import { RepoQuery, RepoQueryLive } from "./code/repo-query.ts"
import { liveCwdGit } from "./identity/cwd-git.ts"
import { resolveCwdProjectKey } from "./identity/cwd-remote.ts"
import { parseProjectKey } from "./identity/project-key.ts"
import { exitCodeFor, harvestErrorMessage, type HarvestError } from "./errors/exit-code-for.ts"
import { BadArgumentsError } from "./errors/bad-arguments-error.ts"
import type { PrRef } from "./domain/pr-ref.ts"
import { runPostLive } from "./post/run-post.ts"
import { GithubClient } from "./github/github-client.ts"
import { GithubClientLive } from "./github/github-client-live.ts"
import { IdentityListsLive, type IdentityListsService } from "./identity/lists.ts"
import { describeLensError, type LensError } from "./lens/errors.ts"
import { lensApply, lensPrepare } from "./lens/index.ts"
import { formatLogLine } from "./log/format-log-line.ts"
import { VaultLogger } from "./log/vault-logger.ts"
import { vaultLoggerLive } from "./log/vault-logger-live.ts"
import { runContext } from "./run/context-run.ts"
import { harvest } from "./run/harvest-run.ts"
import { runQueue } from "./run/queue-run.ts"

/**
 * Pattern file next to the bundle: `<harvest.mjs dir>/../shared/secret-patterns.txt`.
 */
function patternsFile(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", "shared", "secret-patterns.txt")
}

/**
 * Runs the parsed command. Lens paths are absolute before the effect sees them.
 * Lens effects need `FileSystem` only. `Clock` has a default and stays provided for `DateTime.now`.
 */
function dispatch(
  config: HarvestConfig,
  env: Readonly<Record<string, string | undefined>>,
): Effect.Effect<unknown, HarvestError | LensError, GithubClient | VaultLogger | FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner | CodeRemote | RepoQuery | IdentityListsService> {
  const command = config.command
  const vaultDir = absolutePath(config.vaultDir, env)
  const stateDir = absolutePath(config.stateDir, env)
  const rooted = { ...config, vaultDir, stateDir }
  if (command._tag === "post") return runPostLive(command.pr, command.event, vaultDir)
  if (command._tag === "context") return contextRun(rooted, command.pr)
  if (command._tag === "queue") return runQueue(rooted)
  if (command._tag === "lens-prepare") {
    return lensPrepare({
      changedFile: absolutePath(command.changed, env),
      vaultDir,
      stateDir,
      batchSize: config.lensBatch,
      batchBytes: config.lensBatchBytes,
      dropAfter: config.lensDropAfter,
    })
  }
  if (command._tag === "lens-apply") {
    return lensApply({ batchFile: absolutePath(command.batch, env), vaultDir, stateDir })
  }
  return harvest(rooted)
}

/**
 * `context --pr <n>` resolves owner and repo from the current directory. Any other context ref is used as given.
 */
function contextRun(config: HarvestConfig, pr: PrRef | BarePull) {
  if (!isBarePull(pr)) return runContext(config, pr)
  return Effect.gen(function* () {
    const resolved = yield* resolveBare(pr.number)
    return yield* runContext(config, resolved)
  })
}

/**
 * The current directory's project, plus the bare pull-request number. Exit 2 when git has no key.
 */
function resolveBare(number: number): Effect.Effect<PrRef, BadArgumentsError> {
  return Effect.gen(function* () {
    const key = yield* resolveCwdProjectKey(process.cwd(), liveCwdGit)
    const parts = key === null ? null : parseProjectKey(key)
    if (parts === null) {
      return yield* new BadArgumentsError({ message: "could not resolve owner/repo from the current directory" })
    }
    return { owner: parts.owner, repo: parts.repo, number }
  })
}

/**
 * Builds the process effect. Success is an exit code. Typed failures are caught here.
 */
function harvestMain(argv: readonly string[], env: Readonly<Record<string, string | undefined>>): Effect.Effect<number> {
  return Effect.gen(function* () {
    const args = yield* parseArgs([...argv], env)
    const platform = nodeServices
    const config = yield* harvestConfig(args, env, patternsFile()).pipe(Effect.provide(platform))
    const stateDir = absolutePath(config.stateDir, env)
    const logger = vaultLoggerLive(stateDir).pipe(Layer.provide(platform))
    const lists = IdentityListsLive.pipe(Layer.provide(logger), Layer.provide(platform))
    const github = GithubClientLive.pipe(Layer.provide(logger), Layer.provide(platform))
    const result = yield* dispatch(config, env).pipe(
      Effect.provide(Layer.mergeAll(logger, lists, github, platform, CodeRemoteLive, RepoQueryLive)),
      Effect.provideService(Clock.Clock, liveClock),
    )
    yield* Effect.sync(() => {
      process.stdout.write(`${JSON.stringify(result)}\n`)
    })
    return 0
  }).pipe(
    Effect.catchTag("LensInvalidInput", (error) => Effect.succeed(failLens(error))),
    Effect.catchTag("LensWriteError", (error) => Effect.succeed(failLens(error))),
    Effect.catch((error: HarvestError) => Effect.succeed(fail(error))),
  )
}

/**
 * Logs a terminal harvest failure and returns its contract exit code.
 */
function fail(error: HarvestError): number {
  process.stderr.write(`${formatLogLine(Date.now(), harvestErrorMessage(error))}\n`)
  return exitCodeFor(error)
}

/**
 * Logs a lens failure and returns the exit code it carries.
 */
function failLens(error: LensError): number {
  process.stderr.write(`${formatLogLine(Date.now(), `ERROR ${describeLensError(error)}`)}\n`)
  return error.exitCode
}

/**
 * Exits with the effect's number. A defect exits 1. Exit 0 still ends the process.
 */
const teardown: Runtime.Teardown = (exit, onExit) => {
  if (Exit.isSuccess(exit) && typeof exit.value === "number") {
    onExit(exit.value)
    if (exit.value === 0) process.exit(0)
    return
  }
  process.stderr.write(`${formatLogLine(Date.now(), "harvest failed")}\n`)
  onExit(1)
}

if (!nodeVersionSupported(process.versions.node)) {
  process.stderr.write(`${formatLogLine(Date.now(), `ERROR Node ${process.versions.node} is below 22.19`)}\n`)
  process.exit(2)
}

runMain(harvestMain(process.argv.slice(2), process.env), {
  disableErrorReporting: true,
  teardown,
})
