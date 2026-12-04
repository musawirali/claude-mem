import {
  GIT_CREDENTIAL_BLANK,
  GIT_CREDENTIAL_GH,
  GIT_FILE_PROTOCOL,
  GIT_FS_MONITOR_OFF,
  GIT_HOOKS_OFF,
  GIT_NO_SUBMODULES,
  GIT_NO_SYMLINKS,
} from "./constants.ts"
import type { FileProtocol } from "./file-protocol.ts"

/**
 * The `-c` arguments every git invocation starts with.
 * `protocol` is `never` from the live remote. A test Layer may pass the other value.
 */
export function gitConfigArgs(protocol: FileProtocol): readonly string[] {
  return [
    "-c", GIT_CREDENTIAL_BLANK,
    "-c", GIT_CREDENTIAL_GH,
    "-c", GIT_HOOKS_OFF,
    "-c", GIT_FS_MONITOR_OFF,
    "-c", GIT_NO_SYMLINKS,
    "-c", `${GIT_FILE_PROTOCOL}=${protocol}`,
    "-c", GIT_NO_SUBMODULES,
  ]
}
