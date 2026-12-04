import { layer as nodeServices } from "@effect/platform-node/NodeServices"
import { Clock, Effect, Layer } from "effect"
import type { LensEffect } from "../../../src/lens/api.ts"
import { LensInvalidInput, LensWriteError } from "../../../src/lens/errors.ts"

/** The UTC day every lens test treats as today. */
export const TODAY = "2026-12-03"

/** 15:00 UTC on {@link TODAY}. TestClock is set to this before each effect. */
const NOW_MS = Date.parse("2026-12-03T15:00:00.000Z")

/**
 * A clock frozen at {@link NOW_MS}. DateTime.now reads it, so tests never call `new Date`.
 * TestClock's layer type does not satisfy Clock under exactOptionalPropertyTypes.
 */
const fixedClock: Clock.Clock = {
  currentTimeMillisUnsafe: () => NOW_MS,
  currentTimeMillis: Effect.succeed(NOW_MS),
  currentTimeNanosUnsafe: () => BigInt(NOW_MS) * 1_000_000n,
  currentTimeNanos: Effect.succeed(BigInt(NOW_MS) * 1_000_000n),
  monotonicTimeNanosUnsafe: () => BigInt(NOW_MS) * 1_000_000n,
  monotonicTimeNanos: Effect.succeed(BigInt(NOW_MS) * 1_000_000n),
  sleep: () => Effect.void,
}

/**
 * Runs a lens effect with a real filesystem and a frozen clock.
 */
export const runLens = <A>(effect: LensEffect<A>): Promise<A> =>
  Effect.runPromise(Effect.provide(
    Effect.provide(effect, Layer.succeed(Clock.Clock, fixedClock)),
    nodeServices,
  ))

/**
 * Runs a lens effect that is expected to fail, and returns the failure.
 * Throws when the effect succeeds.
 */
export const runFail = async <A>(effect: LensEffect<A>): Promise<unknown> => {
  try {
    await runLens(effect)
  } catch (error) {
    return error
  }
  throw new Error("expected the lens effect to fail")
}

/**
 * True when a failed effect is a bad-input error with exit code 2.
 */
export const isInvalid = (error: unknown): error is LensInvalidInput =>
  error instanceof LensInvalidInput && error.exitCode === 2

/**
 * True when a failed effect is a filesystem error with exit code 5.
 */
export const isWriteError = (error: unknown): error is LensWriteError =>
  error instanceof LensWriteError && error.exitCode === 5
