import { MS_PER_DAY } from "../constants.ts"

/** Clears every configured credential helper before the `gh` helper is set. */
export const GIT_CREDENTIAL_BLANK = "credential.helper="

/** Uses the logged-in `gh` account without writing git config. */
export const GIT_CREDENTIAL_GH = "credential.helper=!gh auth git-credential"

/** Hooks are read from `/dev/null`, so a repo hook cannot run. */
export const GIT_HOOKS_OFF = "core.hooksPath=/dev/null"

/** Stops a filesystem monitor from executing repository code. */
export const GIT_FS_MONITOR_OFF = "core.fsmonitor=false"

/** A symlink in a pull request is stored as a text file, not a link. */
export const GIT_NO_SYMLINKS = "core.symlinks=false"

/** A clone or fetch does not recurse into submodules. */
export const GIT_NO_SUBMODULES = "submodule.recurse=false"

/** The `-c` key whose value is `never` from the live layer. */
export const GIT_FILE_PROTOCOL = "protocol.file.allow"

/** Git does not read the system config. */
export const GIT_CONFIG_NOSYSTEM = "1"

/** Git does not read the user's global config. */
export const GIT_CONFIG_GLOBAL = "/dev/null"

/** No terminal prompt when a credential or host key is missing. */
export const GIT_TERMINAL_PROMPT = "0"

/** Git LFS must not download objects from an untrusted tree. */
export const GIT_LFS_SKIP_SMUDGE = "1"

/** Default branch ref a bare clone records from the remote. */
export const ORIGIN_HEAD = "origin/HEAD"

/** Host used when `GH_HOST` is unset or not a hostname. */
export const DEFAULT_GIT_HOST = "github.com"

/** Markdown files listed on one scope. */
export const SCOPE_DOC_CAP = 15

/** Markdown files listed for the whole repo. */
export const REPO_DOC_CAP = 15

/** Doc files never listed: release logs are long and say little about how the code works. */
export const SKIPPED_DOC = /^changelog/iu

/** A scope map older than this is rebuilt. One day, which is 24 hours. */
export const SCOPE_MAP_MAX_AGE_MS = MS_PER_DAY

/** `codeError` stays one short line. */
export const CODE_ERROR_MAX = 240

/** A code lock older than this may be stolen. A first clone can take longer than ten minutes. */
export const LOCK_STALE_MS = 2 * 60 * 60 * 1000

/** A lock with no pid file is stolen only after this long, so a mkdir cannot be taken mid-write. */
export const LOCK_PID_GRACE_MS = 10_000

/** Pause between attempts to take a held code lock. */
export const LOCK_POLL_MS = 1_000

/** `context` waits this many polls, which is 15 minutes. */
export const CONTEXT_LOCK_ATTEMPTS = 15 * 60

/** `sync` waits this many polls, which is 10 seconds, then skips the scope map. */
export const SYNC_LOCK_ATTEMPTS = 10

/** A worktree used this recently is kept even past the count cap. */
export const RECENT_WORKTREE_MS = 2 * 60 * 60 * 1000

/** A bare clone with no worktrees is removed after this long without a fetch. */
export const CLONE_IDLE_MS = 30 * MS_PER_DAY

/** `git clone` is killed after this long. */
export const CLONE_TIMEOUT_MS = 30 * 60 * 1000

/** `git fetch` is killed after this long. */
export const FETCH_TIMEOUT_MS = 10 * 60 * 1000

/** `git worktree add` is killed after this long. */
export const WORKTREE_ADD_TIMEOUT_MS = 20 * 60 * 1000

/** Every other git call is killed after this long. */
export const GIT_TIMEOUT_MS = 2 * 60 * 1000

/** Second fetch when the pull-request head is not in the clone yet. */
export const FETCH_RETRY_MS = 5_000

/** The one line `codeError` uses when the head is still missing after the second fetch. */
export const HEAD_NOT_READY = "the PR's latest commit isn't fetchable yet; run the brief again in a minute"

/** The one line `codeError` uses when another brief holds the repo lock. */
export const CODE_LOCK_HELD = "another brief is still downloading this repo"

/** Nested doc walks stop after this many directories below `docs/` or `adr/`. */
export const DOC_DEPTH = 4

/** A doc walk stops after this many directory entries. */
export const DOC_WALK_CAP = 2_000

/** Folders that are not docs and are not scopes. */
export const IGNORED_DIRS: readonly string[] = [
  "node_modules", "vendor", ".git", "dist", "build", "target", ".venv", "__pycache__",
]

/** The fixed `-c` list was not the one this process is allowed to run. */
export const GIT_CONFIG_REFUSED = "git config is not the fixed set"

/** The git subcommand is not one of the cache operations. */
export const GIT_COMMAND_REFUSED = "git command is not allowed"

/** A path argument is outside `<state>/code`. */
export const GIT_PATH_REFUSED = "git path is outside the code cache"

/** The clone URL is not the canonical HTTPS remote, or `file://` outside tests. */
export const GIT_URL_REFUSED = "git remote url is not allowed"

/** A worktree or cat-file argument was not a 40- or 64-character commit id. */
export const GIT_SHA_REFUSED = "git sha is not 40 or 64 lowercase hex characters"
