import { Clock, Duration, Effect } from "effect"

/**
 * The system clock. `sleep` uses a timer directly so providing this clock cannot recurse through `Effect.sleep`.
 */
export const liveClock: Clock.Clock = {
  currentTimeMillisUnsafe: () => Date.now(),
  currentTimeMillis: Effect.sync(() => Date.now()),
  monotonicTimeNanosUnsafe: () => process.hrtime.bigint(),
  monotonicTimeNanos: Effect.sync(() => process.hrtime.bigint()),
  currentTimeNanosUnsafe: () => process.hrtime.bigint(),
  currentTimeNanos: Effect.sync(() => process.hrtime.bigint()),
  sleep: (duration: Duration.Duration) =>
    Effect.promise(() => new Promise((resolve) => setTimeout(resolve, Duration.toMillis(duration)))),
}
