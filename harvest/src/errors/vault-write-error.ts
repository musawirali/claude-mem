import { Data } from "effect"

/** Writing or reading the vault or the state directory failed. Exit code 5. */
export class VaultWriteError extends Data.TaggedError("VaultWriteError")<{
  readonly message: string
  readonly path: string
}> {}
