import { FILE_PROTOCOL_NEVER, type FileProtocol } from "./file-protocol.ts"
import { isFileCloneUrl, isHttpsCloneUrl } from "./git-host.ts"

/** Forty or sixty-four lowercase hex characters. */
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u

/** `+refs/pull/<n>/head:refs/vault/pr/<n>` with the same number on both sides. */
const PULL_REFSPEC = /^\+refs\/pull\/([1-9][0-9]*)\/head:refs\/vault\/pr\/\1$/u

/** `refs/vault/pr/<n>` with no plus. */
const PR_REF = /^refs\/vault\/pr\/([1-9][0-9]*)$/u

/** A branch name the default-branch fetch may use. `..` is rejected. */
const BRANCH = /^[A-Za-z0-9._/-]+$/u

const DEFAULT_PREFIX = "+refs/heads/"
const DEFAULT_SUFFIX = ":refs/vault/default"

/**
 * True when `value` is a full commit id.
 */
export function isSha(value: string): boolean {
  return SHA.test(value)
}

/**
 * The first seven characters of a commit id. Worktree directory names use this.
 */
export function sha7(value: string): string {
  return value.slice(0, 7)
}

/**
 * True when `value` is a branch name the cache may fetch.
 */
export function isBranch(value: string): boolean {
  return BRANCH.test(value) && !value.includes("..")
}

/**
 * True when `value` is the pull-request fetch refspec.
 */
export function isPullRefspec(value: string): boolean {
  return PULL_REFSPEC.test(value)
}

/**
 * True when `value` fetches one branch into `refs/vault/default`.
 */
export function isDefaultRefspec(value: string): boolean {
  if (!value.startsWith(DEFAULT_PREFIX) || !value.endsWith(DEFAULT_SUFFIX)) return false
  return isBranch(value.slice(DEFAULT_PREFIX.length, value.length - DEFAULT_SUFFIX.length))
}

/**
 * True when `value` is one of the two fetch refspecs.
 */
export function isFetchRefspec(value: string): boolean {
  return isPullRefspec(value) || isDefaultRefspec(value)
}

/**
 * The pull-request fetch refspec.
 */
export function pullRefspec(number: number): string {
  return `+refs/pull/${number}/head:refs/vault/pr/${number}`
}

/**
 * The default-branch fetch refspec.
 */
export function defaultRefspec(branch: string): string {
  return `${DEFAULT_PREFIX}${branch}${DEFAULT_SUFFIX}`
}

/**
 * `refs/vault/pr/<n>`, the ref `update-ref -d` deletes.
 */
export function prRef(number: number): string {
  return `refs/vault/pr/${number}`
}

/**
 * True when `value` is `refs/vault/pr/<n>`.
 */
export function isPrRef(value: string): boolean {
  return PR_REF.test(value)
}

/**
 * `<sha>^{commit}`, the argument of `cat-file -e`.
 */
export function commitObject(sha: string): string {
  return `${sha}^{commit}`
}

/**
 * True when `value` is `<sha>^{commit}`.
 */
export function isCommitObject(value: string): boolean {
  const suffix = "^{commit}"
  if (!value.endsWith(suffix)) return false
  return isSha(value.slice(0, value.length - suffix.length))
}

/**
 * True when `value` is a root `package.json` or `Cargo.toml` blob on the default ref.
 */
export function isRootBlob(value: string): boolean {
  return value === "refs/vault/default:package.json" || value === "refs/vault/default:Cargo.toml"
}

/**
 * HTTPS is allowed. A `file://` URL is allowed only for the test protocol value.
 */
export function urlAllowed(url: string, protocol: FileProtocol): boolean {
  if (isHttpsCloneUrl(url)) return true
  return protocol !== FILE_PROTOCOL_NEVER && isFileCloneUrl(url)
}
