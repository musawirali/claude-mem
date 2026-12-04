import { gitConfigArgs } from "./git-config.ts"
import type { FileProtocol } from "./file-protocol.ts"
import { commitObject, defaultRefspec, prRef, pullRefspec } from "./git-url.ts"

const DEFAULT_REV = "refs/vault/default^{commit}"
const DEFAULT_TREE = "refs/vault/default"

/**
 * `git clone --bare --filter=blob:none -- <url> <dest>`.
 */
export function cloneArgs(url: string, dest: string, protocol: FileProtocol): readonly string[] {
  return [...gitConfigArgs(protocol), "clone", "--bare", "--filter=blob:none", "--", url, dest]
}

/**
 * Fetches one allowed refspec into the bare clone.
 */
export function fetchArgs(bare: string, spec: string, protocol: FileProtocol): readonly string[] {
  return [...gitConfigArgs(protocol), "-C", bare, "fetch", "origin", spec]
}

/**
 * Fetches `refs/pull/<n>/head`.
 */
export function fetchPullArgs(bare: string, pr: number, protocol: FileProtocol): readonly string[] {
  return fetchArgs(bare, pullRefspec(pr), protocol)
}

/**
 * Fetches the default branch into `refs/vault/default`.
 */
export function fetchDefaultArgs(bare: string, branch: string, protocol: FileProtocol): readonly string[] {
  return fetchArgs(bare, defaultRefspec(branch), protocol)
}

/**
 * Adds a detached worktree at `sha`. The worktree is not moved later.
 */
export function worktreeAddArgs(bare: string, worktree: string, sha: string, protocol: FileProtocol): readonly string[] {
  return [...gitConfigArgs(protocol), "-C", bare, "worktree", "add", "--detach", "--", worktree, sha]
}

/**
 * Deletes one worktree directory and its registration.
 */
export function worktreeRemoveArgs(bare: string, worktree: string, protocol: FileProtocol): readonly string[] {
  return [...gitConfigArgs(protocol), "-C", bare, "worktree", "remove", "--force", "--", worktree]
}

/**
 * Drops worktree registrations whose directories are already gone.
 */
export function worktreePruneArgs(bare: string, protocol: FileProtocol): readonly string[] {
  return [...gitConfigArgs(protocol), "-C", bare, "worktree", "prune"]
}

/**
 * Deletes `refs/vault/pr/<n>` after that pull request's last worktree is gone.
 */
export function updateRefDeleteArgs(bare: string, pr: number, protocol: FileProtocol): readonly string[] {
  return [...gitConfigArgs(protocol), "-C", bare, "update-ref", "-d", prRef(pr)]
}

/**
 * Exits 0 when `sha` is a commit object.
 */
export function catFileExistsArgs(bare: string, sha: string, protocol: FileProtocol): readonly string[] {
  return [...gitConfigArgs(protocol), "-C", bare, "cat-file", "-e", commitObject(sha)]
}

/**
 * Prints one root blob. `file` is `package.json` or `Cargo.toml`.
 */
export function catFileBlobArgs(bare: string, file: string, protocol: FileProtocol): readonly string[] {
  return [...gitConfigArgs(protocol), "-C", bare, "cat-file", "blob", `${DEFAULT_TREE}:${file}`]
}

/**
 * The commit id of `refs/vault/default`.
 */
export function revParseDefaultArgs(bare: string, protocol: FileProtocol): readonly string[] {
  return [...gitConfigArgs(protocol), "-C", bare, "rev-parse", "--verify", DEFAULT_REV]
}

/**
 * Every file on `refs/vault/default`, NUL-separated.
 */
export function lsTreeArgs(bare: string, protocol: FileProtocol): readonly string[] {
  return [...gitConfigArgs(protocol), "-C", bare, "ls-tree", "-r", "-z", "--name-only", DEFAULT_TREE]
}
