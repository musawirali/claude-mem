import { Context, type Effect } from "effect"

/** Stderr and state-dir log. Failures to append must not fail the harvest. */
export class VaultLogger extends Context.Service<
  VaultLogger,
  {
    readonly log: (message: string) => Effect.Effect<void>
  }
>()("harvest/VaultLogger") {}
