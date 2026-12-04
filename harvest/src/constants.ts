/** Default GitHub org when no flag, no `VAULT_GITHUB_ORG`, and no saved `github_org` is set. Empty searches every visible repo. */
export const DEFAULT_ORG = ""

/** Bot logins used when `VAULT_REVIEW_IGNORE_LOGINS` is unset. */
export const DEFAULT_IGNORE_LOGINS = "copilot-pull-request-reviewer"

/** Lookback when the run has no flag and no readable sync file. */
export const DEFAULT_LOOKBACK_DAYS = 90

/** GitHub list endpoints default to 30 and do not warn. Search always asks for 100. */
export const SEARCH_PAGE_SIZE = 100

/** GraphQL connections are followed once they pass this page size. */
export const GRAPHQL_PAGE_SIZE = 100

/** The Search API stops returning items after 1,000 hits. */
export const MAX_SEARCH_PAGES = 10

/** Split a search when GitHub reports more than this, before the 1,000 cap. */
export const SEARCH_SPLIT_AT = 900

/** Overlap subtracted from `lastSyncedAt` so a boundary update is not missed. */
export const SYNC_OVERLAP_MS = 15 * 60 * 1000

/** Per-PR failures kept in `retry` before the PR is dropped. */
export const PR_ATTEMPT_LIMIT = 3

/** Follow-up connection pages before the harvester treats the cursor as stuck. */
export const MAX_GRAPHQL_PAGES = 50

/** Note bodies are cut to this many characters. */
export const BODY_MAX_CHARS = 4000

/** Appended when a body is cut. The ellipsis is U+2026. */
export const BODY_CUT_SUFFIX = " \u2026(cut)"

/** Diff hunks keep this many trailing lines. */
export const DIFF_HUNK_LINES = 12

/** File list rows before the overflow line. */
export const FILE_LIST_CAP = 300

/** How many pull requests are fetched at once. */
export const FETCH_CONCURRENCY = 4

/** Retries after the first attempt. Five tries total. */
export const RETRY_EXTRA_ATTEMPTS = 4

/** First delay of the exponential GitHub backoff. */
export const RETRY_BASE_MS = 500

/** Cap on the backoff itself. `Retry-After` can still raise the wait. */
export const RETRY_BACKOFF_CAP_MS = 30_000

/**
 * Cap on a single `Retry-After` wait.
 * A multi-hour value would stall a session, so the run fails instead of sleeping longer.
 */
export const RETRY_AFTER_CAP_MS = 120_000

/** Success, including a run that found nothing new. */
export const EXIT_OK = 0

/** The command line does not match the contract. */
export const EXIT_BAD_ARGS = 2

/** `gh` is missing or not logged in. */
export const EXIT_GH_UNAVAILABLE = 3

/** GitHub failed after retries, or returned a response we cannot decode. */
export const EXIT_GITHUB = 4

/** A vault or state write failed. */
export const EXIT_VAULT = 5

/** The pull request was opened by the logged-in user. Context stops; sync counts a skip. */
export const EXIT_OWN_PR = 6

/** The review POST was sent and the outcome is not known. Do not retry it. */
export const EXIT_POST_UNKNOWN = 7

/** Log component name. */
export const LOG_COMPONENT = "harvest"

/** Sync cursor file inside the state directory. */
export const STATE_FILE_NAME = "review-sync.json"

/** `review-sync.json` layout. A missing or different value drops the cursor and clears lens state. */
export const REVIEW_SYNC_LAYOUT = 2

/** Log file inside the state directory passed to this run. */
export const LOG_FILE_NAME = "vault.log"

/** Settings file inside the state directory. Written by `config.sh`. */
export const CONFIG_FILE_NAME = "config.json"

/** Unicode minus used in the note's diff stats. */
export const MINUS = "\u2212"

/** Unicode ellipsis used in overflow lines. */
export const ELLIPSIS = "\u2026"

/** Unicode middle dot between note header facts. */
export const MID_DOT = "\u00b7"

/** Placeholder when a review has an empty body. */
export const NO_BODY = "(no body)"

/** Milliseconds in a UTC day. */
export const MS_PER_DAY = 86_400_000

/** Shown when a GitHub account was deleted. */
export const GHOST_LOGIN = "ghost"

/** Vault root when no flag, no `VAULT_DIR`, and no saved `vault_dir` is set. */
export const DEFAULT_VAULT_DIR = "~/.claude/vault"

/** State root when `VAULT_STATE_DIR` is unset. */
export const DEFAULT_STATE_DIR = "~/.claude/vault-state"

/** PR worktrees kept per repo when `VAULT_CODE_MAX_WORKTREES` is unset. */
export const DEFAULT_CODE_MAX_WORKTREES = 3

/** Idle days before a PR worktree is removed when `VAULT_CODE_IDLE_DAYS` is unset. */
export const DEFAULT_CODE_IDLE_DAYS = 7

/** PRs in one lens batch when `VAULT_LENS_BATCH` is unset. */
export const DEFAULT_LENS_BATCH = 40

/** Bytes in one lens batch when `VAULT_LENS_BATCH_BYTES` is unset. */
export const DEFAULT_LENS_BATCH_BYTES = 150_000

/** Rejected replies for one PR before `lens prepare` stops retrying it. */
export const DEFAULT_LENS_DROP_AFTER = 4

/** Context cuts the pull-request body here. */
export const CONTEXT_BODY_CHARS = 6000

/** Context cuts one of my review bodies here. */
export const CONTEXT_REVIEW_CHARS = 1500

/** Context cuts a thread's first and last comment here. */
export const CONTEXT_THREAD_CHARS = 400

/** A related note cuts each comment body here. */
export const RELATED_COMMENT_CHARS = 600

/** Related notes returned for one pull request. */
export const RELATED_LIMIT = 5

/** Unabsorbed brief feedback lines kept on a context document. */
export const FEEDBACK_LIMIT = 20

/** Brief sections older than this many days are left out of recent feedback. */
export const FEEDBACK_LOOKBACK_DAYS = 90

/** File-overlapping rules kept on a context document. */
export const FILE_RULE_LIMIT = 30

/** File-overlapping decisions kept on a context document. */
export const FILE_DECISION_LIMIT = 10

/** Most project notes on one context document. */
export const PROJECT_NOTE_LIMIT = 15

/** Matching session logs kept when a pull request has a scope. */
export const SESSION_SCOPED_LIMIT = 5

/** Session logs kept for a repo-level pull request, or when none match. */
export const SESSION_FALLBACK_LIMIT = 3

/** Decision notes that mention this project. */
export const DECISION_NOTE_LIMIT = 4

/** Atom notes that mention this project. */
export const ATOM_NOTE_LIMIT = 3

/** Scope README notes kept, in the order of the scopes parameter. */
export const SCOPE_NOTE_LIMIT = 5

/** Markdown files read from one folder. The newest files by modification time win. */
export const NOTE_SCAN_LIMIT = 200

/** Sample comments kept so a brief can match the engineer's voice. */
export const VOICE_LIMIT = 6

/** A voice sample shorter than this is too small to imitate. */
export const VOICE_MIN_CHARS = 20

/** A voice sample is cut to this many characters. */
export const VOICE_MAX_CHARS = 300

/** A parent directory needs this many of my threads to be a hot spot. */
export const HOT_SPOT_THREADS = 3

/** Those threads must come from at least this many pull requests. */
export const HOT_SPOT_PRS = 2

/** Open review requests the queue will return. */
export const QUEUE_CAP = 50

/** Alias count in one queue GraphQL document. */
export const QUEUE_BATCH = 8

/** Brief diffs older than this are deleted. */
export const BRIEF_DIFF_MS = 14 * MS_PER_DAY

/** Commits read from the end of a pull request for `commitsSince`. */
export const COMMIT_PAGE = 100

/** Placeholder written over every secret match. */
export const REDACTED = "[REDACTED]"
