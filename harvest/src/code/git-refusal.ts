import { GIT_COMMAND_REFUSED, GIT_CONFIG_REFUSED, GIT_PATH_REFUSED, GIT_SHA_REFUSED, GIT_URL_REFUSED } from "./constants.ts"
import { gitConfigArgs } from "./git-config.ts"
import { isCommitObject, isFetchRefspec, isPrRef, isRootBlob, isSha, urlAllowed } from "./git-url.ts"
import { isInsideCache } from "./inside-cache.ts"
import type { FileProtocol } from "./file-protocol.ts"

/** What one git invocation is allowed to touch. */
export interface GitLimits {
  readonly cacheRoot: string
  readonly fileProtocol: FileProtocol
}

/**
 * Why these arguments must not run, or null when they match one allowed shape.
 * Called before the process starts.
 */
export function gitRefusal(args: readonly string[], limits: GitLimits): string | null {
  const prefix = gitConfigArgs(limits.fileProtocol)
  if (!samePrefix(args, prefix)) return GIT_CONFIG_REFUSED
  return tailRefusal(args.slice(prefix.length), limits)
}

/**
 * True when `args` begins with `prefix`.
 */
function samePrefix(args: readonly string[], prefix: readonly string[]): boolean {
  if (args.length < prefix.length) return false
  for (let index = 0; index < prefix.length; index += 1) {
    if (args[index] !== prefix[index]) return false
  }
  return true
}

/**
 * The subcommand after the fixed `-c` prefix.
 */
function tailRefusal(tail: readonly string[], limits: GitLimits): string | null {
  if (tail[0] === "clone") return cloneRefusal(tail, limits)
  if (tail[0] === "-C") return dashCRefusal(tail, limits)
  return GIT_COMMAND_REFUSED
}

/**
 * `clone --bare --filter=blob:none -- <url> <dest>` with `dest` inside the cache.
 */
function cloneRefusal(tail: readonly string[], limits: GitLimits): string | null {
  if (tail.length !== 6 || tail[1] !== "--bare" || tail[2] !== "--filter=blob:none" || tail[3] !== "--") {
    return GIT_COMMAND_REFUSED
  }
  const url = tail[4]
  const dest = tail[5]
  if (url === undefined || dest === undefined) return GIT_COMMAND_REFUSED
  if (!urlAllowed(url, limits.fileProtocol)) return GIT_URL_REFUSED
  if (!isInsideCache(limits.cacheRoot, dest)) return GIT_PATH_REFUSED
  return null
}

/**
 * A command whose repository is the `-C` directory.
 */
function dashCRefusal(tail: readonly string[], limits: GitLimits): string | null {
  const dir = tail[1]
  if (dir === undefined || !isInsideCache(limits.cacheRoot, dir)) return GIT_PATH_REFUSED
  const command = tail[2]
  if (command === "fetch") return fetchRefusal(tail)
  if (command === "worktree") return worktreeRefusal(tail, limits)
  if (command === "update-ref") return updateRefRefusal(tail)
  if (command === "cat-file") return catFileRefusal(tail)
  if (command === "rev-parse") return revParseRefusal(tail)
  if (command === "ls-tree") return lsTreeRefusal(tail)
  return GIT_COMMAND_REFUSED
}

/**
 * `fetch origin <refspec>` with one of the two refspecs.
 */
function fetchRefusal(tail: readonly string[]): string | null {
  if (tail.length !== 5 || tail[3] !== "origin") return GIT_COMMAND_REFUSED
  const spec = tail[4]
  if (spec === undefined || !isFetchRefspec(spec)) return GIT_COMMAND_REFUSED
  return null
}

/**
 * `worktree add`, `worktree remove`, or `worktree prune`.
 */
function worktreeRefusal(tail: readonly string[], limits: GitLimits): string | null {
  if (tail[3] === "prune") return tail.length === 4 ? null : GIT_COMMAND_REFUSED
  if (tail[3] === "add") return addRefusal(tail, limits)
  if (tail[3] === "remove") return removeRefusal(tail, limits)
  return GIT_COMMAND_REFUSED
}

/**
 * `worktree add --detach -- <worktree> <sha>`.
 */
function addRefusal(tail: readonly string[], limits: GitLimits): string | null {
  if (tail.length !== 8 || tail[4] !== "--detach" || tail[5] !== "--") return GIT_COMMAND_REFUSED
  const worktree = tail[6]
  const sha = tail[7]
  if (worktree === undefined || sha === undefined) return GIT_COMMAND_REFUSED
  if (!isInsideCache(limits.cacheRoot, worktree)) return GIT_PATH_REFUSED
  if (!isSha(sha)) return GIT_SHA_REFUSED
  return null
}

/**
 * `worktree remove --force -- <worktree>`.
 */
function removeRefusal(tail: readonly string[], limits: GitLimits): string | null {
  if (tail.length !== 7 || tail[4] !== "--force" || tail[5] !== "--") return GIT_COMMAND_REFUSED
  const worktree = tail[6]
  if (worktree === undefined || !isInsideCache(limits.cacheRoot, worktree)) return GIT_PATH_REFUSED
  return null
}

/**
 * `update-ref -d refs/vault/pr/<n>`.
 */
function updateRefRefusal(tail: readonly string[]): string | null {
  if (tail.length !== 5 || tail[3] !== "-d") return GIT_COMMAND_REFUSED
  const ref = tail[4]
  if (ref === undefined || !isPrRef(ref)) return GIT_COMMAND_REFUSED
  return null
}

/**
 * `cat-file -e <sha>^{commit}` or `cat-file blob refs/vault/default:<root file>`.
 */
function catFileRefusal(tail: readonly string[]): string | null {
  if (tail.length !== 5) return GIT_COMMAND_REFUSED
  const mode = tail[3]
  const object = tail[4]
  if (mode === "-e" && object !== undefined && isCommitObject(object)) return null
  if (mode === "blob" && object !== undefined && isRootBlob(object)) return null
  return GIT_COMMAND_REFUSED
}

/**
 * `rev-parse --verify refs/vault/default^{commit}`.
 */
function revParseRefusal(tail: readonly string[]): string | null {
  if (tail.length !== 5 || tail[3] !== "--verify" || tail[4] !== "refs/vault/default^{commit}") return GIT_COMMAND_REFUSED
  return null
}

/**
 * `ls-tree -r -z --name-only refs/vault/default`.
 */
function lsTreeRefusal(tail: readonly string[]): string | null {
  if (tail.length !== 7 || tail[3] !== "-r" || tail[4] !== "-z") return GIT_COMMAND_REFUSED
  if (tail[5] !== "--name-only" || tail[6] !== "refs/vault/default") return GIT_COMMAND_REFUSED
  return null
}

/**
 * Paths the allowlist already accepted. The spawn checks them again after `realpath`.
 */
export function guardedPaths(args: readonly string[], protocol: FileProtocol): readonly string[] {
  const tail = args.slice(gitConfigArgs(protocol).length)
  if (tail[0] === "clone") return one(tail[5])
  const paths = one(tail[1])
  if (tail[2] === "worktree" && (tail[3] === "add" || tail[3] === "remove")) return [...paths, ...one(tail[6])]
  return paths
}

/**
 * One path, or nothing when the token is missing.
 */
function one(token: string | undefined): readonly string[] {
  if (token === undefined) return []
  return [token]
}
