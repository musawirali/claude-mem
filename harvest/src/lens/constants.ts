/**
 * Every lens threshold lives here so scoring, deletion, and caps cannot drift apart.
 * Ages are whole UTC calendar days. "Over N days" means age is greater than N.
 */

/** Half-life of a piece of evidence, in days. Score uses 0.5^(age / this). Age only lowers rank. */
export const HALF_LIFE_DAYS = 365

/** A weakened rule is deleted when its newest evidence is older than this. */
export const WEAKENED_DELETE_AFTER_DAYS = 180

/** Weight of evidence the engineer raised without the brief suggesting it. */
export const ORGANIC_WEIGHT = 1

/** Weight of evidence that repeats a brief point. It can keep a rule, not found one. */
export const BRIEF_WEIGHT = 0.5

/** Concession weakens a rule only once at least this many PRs were conceded. */
export const MIN_CONCEDED_PRS = 2

/** Distinct PRs required before a rule is active rather than a candidate. */
export const MIN_DISTINCT_PRS_ACTIVE = 2

/** Inferred look-for lines stay hidden until they have this many PRs. */
export const LOOK_FOR_INFERRED_MIN = 2

/** One direct feedback point is enough to show a look-for, a skip, or a style line. */
export const FEEDBACK_MIN = 1

/** Active rules rendered. The rest stay in JSON and still rank on the next render. */
export const CAP_ACTIVE = 25

/** Candidate rules rendered. */
export const CAP_CANDIDATES = 15

/** Standing decisions rendered. */
export const CAP_DECISIONS = 15

/** Decision items kept from one PR's reply. Later decision items are logged and dropped. */
export const DECISIONS_PER_PR = 2

/** Tuning lines rendered, look-for, skip, and style together. */
export const CAP_TUNING = 20

/** Wikilinks shown on one rendered line, newest first. */
export const WIKILINKS_PER_LINE = 3

/**
 * Maximum characters of a body copied into the classifier input, before the cut marker.
 * Contract §6b cuts at 8,000. The marker is appended after that, as the PR note does.
 */
export const BODY_MAX_CHARS = 8000

/** Appended when a body is cut. Leading space and ellipsis match the PR-note contract. */
export const BODY_CUT_SUFFIX = " \u2026(cut)"

/**
 * Batch size, byte cap, and drop-after. The numbers live in `harvest/src/constants.ts`.
 */
export {
  DEFAULT_LENS_BATCH as DEFAULT_BATCH_SIZE,
  DEFAULT_LENS_BATCH_BYTES as DEFAULT_BATCH_BYTES,
  DEFAULT_LENS_DROP_AFTER as DEFAULT_DROP_AFTER,
} from "../constants.ts"

/** Milliseconds in a UTC day, used to turn a duration into a whole-day age. */
export const MS_PER_DAY = 86_400_000

/** How the engineer is named in harvested files. */
export const ME = "me"

/** Lens document version written by apply. */
export const LENS_VERSION = 1

/** Vault folder that holds one directory per repo. */
export const PROJECTS_DIR = "20-Projects"

/** Folder of PR notes and briefs inside a project. */
export const REVIEWS_DIR = "reviews"

/** Data file apply owns. */
export const LENS_JSON_NAME = "review-lens.json"

/** Rendered lens. Apply rewrites everything except the My rules section. */
export const LENS_MD_NAME = "review-lens.md"

/** State directory for batches and pending.txt. */
export const STATE_LENS_DIR = "lens"

/** State directory of pseudonymized harvested PR JSON. */
export const HARVEST_DIR = "harvest"

/** PRs batched but not yet applied. */
export const PENDING_FILE = "pending.txt"

/** Log component name. */
export const LOG_COMPONENT = "lens"

/** Heading the engineer and the brief skill own. */
export const MY_RULES_HEADING = "## My rules"

/** Base of the evidence half-life. Score multiplies by this raised to age over half-life. */
export const DECAY_BASE = 0.5

/** Distinct PRs that make a rule a candidate when it is not weakened. */
export const SINGLE_PR_COUNT = 1

/** First id number apply allocates. The first rule is `r-1`. */
export const FIRST_ALLOCATED_ID = 1

/** Exit code for bad arguments or an invalid input file. */
export const EXIT_INVALID_INPUT = 2

/** Exit code for a vault or state write failure. */
export const EXIT_WRITE_FAILURE = 5

/** Suffix of a batch input file. */
export const BATCH_IN_SUFFIX = ".in.json"

/** Suffix of a classifier output file. */
export const BATCH_OUT_SUFFIX = ".out.json"

/** The only batch index prepare writes. Later PRs wait for the next round. */
export const BATCH_INDEX = 1

/** Random bytes in an atomic-write temporary suffix. */
export const TEMP_SUFFIX_BYTES = 4

/** Start of `YYYY-MM-DD` inside an ISO timestamp. */
export const LOG_DATE_START = 0

/** End of `YYYY-MM-DD` inside an ISO timestamp, exclusive. */
export const LOG_DATE_END = 10

/** Start of `HH:MM:SS` inside an ISO timestamp, after `T`. */
export const LOG_TIME_START = 11

/** End of `HH:MM:SS` inside an ISO timestamp, exclusive. */
export const LOG_TIME_END = 19

/** Longest classifier statement apply will store. The prompt asks for a shorter sentence. */
export const STATEMENT_MAX_CHARS = 500

/** Longest `newKey` the classifier may invent. */
export const NEW_KEY_MAX_CHARS = 64

/** Most items one PR may carry in a classifier file. */
export const MAX_ITEMS_PER_PR = 100

/** Most reword instructions in one classifier file. */
export const MAX_REWORDS = 100

/** Most merge instructions in one classifier file. */
export const MAX_MERGES = 100

/** Most rule ids one merge may drop. */
export const MAX_DROPS_PER_MERGE = 20

/** A classifier file larger than this is rejected before `JSON.parse`. One mebibyte. */
export const OUT_MAX_BYTES = 1_048_576

/** Rejected replies, at the same input hash, after which a PR is batched alone. */
export const ALONE_AFTER_ATTEMPTS = 2

/** Bookkeeping of rejected classifier replies, inside `<state>/lens`. */
export const ATTEMPTS_FILE = "attempts.json"

/**
 * One path segment. `.` and `..` are excluded so a repo cannot escape `20-Projects/`.
 * Harvested JSON keeps GitHub's casing, so `A–Z` is allowed here.
 */
export const SAFE_REPO_PATTERN = /^(?!\.{1,2}$)[A-Za-z0-9._-]+$/u

/**
 * A lowercase `<owner>/<repo>` project key. Neither half is `.` or `..`.
 * This is the `repo` field on a lens, a batch, and a classifier file.
 */
export const SAFE_PROJECT_PATTERN = /^(?!\.{1,2}\/)(?!.*\/\.{1,2}$)[a-z0-9._-]+\/[a-z0-9._-]+$/u
