import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Effect, Layer } from "effect"
import type { HarvestConfig } from "../../src/config/harvest-config.ts"
import { GithubClient } from "../../src/github/github-client.ts"
import { VaultLogger } from "../../src/log/vault-logger.ts"
import { harvest } from "../../src/run/harvest-run.ts"
import { offlineCode } from "./code-layers.ts"
import type { HarvestSummary } from "../../src/run/harvest-summary.ts"

/**
 * Runs a harvest against a fake GitHub client and a real temp vault.
 */
export function runHarvest(config: HarvestConfig, client: GithubClient["Service"]): Promise<HarvestSummary> {
  const logger = Layer.succeed(VaultLogger, { log: () => Effect.void })
  const github = Layer.succeed(GithubClient, client)
  const program = harvest(config).pipe(Effect.provide(Layer.mergeAll(logger, github, nodeServices, offlineCode)))
  return Effect.runPromise(program)
}
