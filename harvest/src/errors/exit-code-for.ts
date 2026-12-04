import { EXIT_BAD_ARGS, EXIT_GH_UNAVAILABLE, EXIT_GITHUB, EXIT_OWN_PR, EXIT_POST_UNKNOWN, EXIT_VAULT } from "../constants.ts"
import { BadArgumentsError } from "./bad-arguments-error.ts"
import { GhUnavailableError } from "./gh-unavailable-error.ts"
import { GithubApiError } from "./github-api-error.ts"
import { OwnPrError } from "./own-pr-error.ts"
import { PostUnknownError } from "./post-unknown-error.ts"
import { VaultWriteError } from "./vault-write-error.ts"

/** Errors that end the process. Not-found pull requests are handled inside the run. */
export type HarvestError = BadArgumentsError | GhUnavailableError | GithubApiError | VaultWriteError | OwnPrError | PostUnknownError

/**
 * Maps a terminal harvest error to the contract's exit code.
 */
export function exitCodeFor(error: HarvestError): number {
  switch (error._tag) {
    case "BadArgumentsError":
      return EXIT_BAD_ARGS
    case "GhUnavailableError":
      return EXIT_GH_UNAVAILABLE
    case "GithubApiError":
      return EXIT_GITHUB
    case "VaultWriteError":
      return EXIT_VAULT
    case "OwnPrError":
      return EXIT_OWN_PR
    case "PostUnknownError":
      return EXIT_POST_UNKNOWN
  }
}

/**
 * One line for stderr. The message already names the failure.
 */
export function harvestErrorMessage(error: HarvestError): string {
  return error.message
}
