---
title: claude-mem contracts
status: draft, revision 2 (after design review)
date: 2026-12-03
---

# Contracts between the pieces

Read [DESIGN.md](DESIGN.md) first. This file fixes the interfaces that more than one piece depends on. Change it only through the lead. Revision 2 takes in the design review in `docs/reviews/design-review-argon.md`.

## 1. Configuration

Two values are plugin `userConfig` options, which Claude Code asks for when the plugin is enabled and keeps under `pluginConfigs` in `settings.json`. Nothing in this plugin edits `settings.json`.

| `userConfig` key | Type | Default | Hooks see | Skills use |
|---|---|---|---|---|
| `vault_dir` | `directory` | `~/.claude/vault` | `CLAUDE_PLUGIN_OPTION_VAULT_DIR` | `${user_config.vault_dir}` |
| `github_org` | `string` | empty (every org) | `CLAUDE_PLUGIN_OPTION_GITHUB_ORG` | `${user_config.github_org}` |

Every script and the harvester resolve each setting in this order: the `VAULT_*` env var, then the `CLAUDE_PLUGIN_OPTION_*` var, then the default. A leading `~` is expanded. `CLAUDE_PLUGIN_OPTION_*` reaches hook processes only, not the Bash commands a skill runs, so skills always pass `--vault "${user_config.vault_dir}" --org "${user_config.github_org}"` (or the matching `VAULT_*` env vars to a script) explicitly. The other settings are env-only, with these defaults:

| Variable | Default | Meaning |
|---|---|---|
| `VAULT_DIR` | from `vault_dir` | Vault root. May be a symlink. |
| `VAULT_GITHUB_ORG` | from `github_org` | Org the harvester searches. Empty means every repo I can see; `--org ""` means the same. Must be a valid GitHub owner name when set (`^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$`), otherwise exit 2. |
| `VAULT_STATE_DIR` | `$HOME/.claude/vault-state` | Breadcrumbs, locks, sync state, harvested JSON, lens batches, log. Never inside the vault. |
| `VAULT_CLAUDE_BIN` | `command -v claude` | `claude` binary for headless runs. |
| `VAULT_SESSION_MODEL` | `haiku` | Session distiller. |
| `VAULT_LENS_MODEL` | `sonnet` | Lens classifier. |
| `VAULT_LENS_BATCH` | `40` | Most PRs in one lens-classifier run. |
| `VAULT_LENS_BATCH_BYTES` | `150000` | Most bytes of batch input in one lens-classifier run. A batch closes at whichever limit it reaches first; a single PR larger than this goes alone. |
| `VAULT_LENS_DROP_AFTER` | `4` | Rejected classifier replies for one PR, at the same input hash, before `lens prepare` stops retrying it (§2d). |
| `VAULT_LENS_MAX_ROUNDS` | `25` | Most `prepare` → classify → `apply` rounds in one review sync. Reaching it with batches still left logs `ERROR`; the rest waits in `pending.txt`. |
| `VAULT_LENS_IMPORT_MAX_ROUNDS` | `500` | The same cap for a review sync given `--days` (the `/vault:pr-setup` import), which can cover years of reviews. |
| `VAULT_REVIEW_IGNORE_LOGINS` | `copilot-pull-request-reviewer` | Logins treated as bots, besides GraphQL type `Bot` and a `[bot]` suffix. |
| `VAULT_MEMORY_MAX_BYTES` | `5000` | Cap on `MEMORY.md`. Checked in code after each session distill (§7). |
| `VAULT_INJECT_MAX_CHARS` | `9500` | Hard cap, in characters, on SessionStart `additionalContext`. Claude Code moves any hook context over 10,000 characters into a file and shows Claude only a 2,000-character preview, so the cap stays under that. |
| `VAULT_PERIODIC_SECONDS` | `1800` | In-session distill interval. |
| `VAULT_PERIODIC_MIN_GROWTH` | `20000` | A periodic distill runs only if the transcript grew by this many bytes since the last distill. |
| `VAULT_CODE_MAX_WORKTREES` | `3` | Most PR worktrees kept per repo in the code cache (§9c). Least recently used go first. |
| `VAULT_CODE_IDLE_DAYS` | `7` | A PR worktree unused this long is removed (§9c). |
| `VAULT_REVIEW_SYNC_SECONDS` | `21600` | Minimum gap between background review syncs started by SessionStart. They start only once `review-sync.json` exists (§7). |

Log: `$VAULT_STATE_DIR/vault.log`, one line per event: `[YYYY-MM-DD HH:MM:SS] <component>: <message>`. A line for a failure starts its message with `ERROR`.

Recursion guard: any process the plugin starts that runs `claude` sets `VAULT_LOGGER_ACTIVE=1`. Every hook exits 0 at once when it is set, or when `CLAUDE_TEAMS_TEAMMATE` is set.

Headless `claude` runs always pass `--strict-mcp-config --mcp-config '{"mcpServers":{}}' --no-session-persistence`, so they start no MCP servers and leave no transcript. (`--bare` is not usable: it ignores OAuth logins.)

### Project key

The project key names `20-Projects/<key>/`, and a scope names an app or lib inside a monorepo. Both are defined once, in §9, and the hooks and the harvester must agree on them exactly: my own work in my local clone and my reviews of PRs in that repo land in the same project and the same scope.

## 2. Harvester CLI

One bundled file, `plugin/dist/harvest.mjs`, Node 22.19+ (Effect 4's Node platform requires it), needs an authenticated `gh` on `PATH`, and `git` for the code cache (§9c). **Only `post` writes to GitHub**, and only the one review it is asked to post; every other subcommand is read-only, and `git` only ever clones and fetches. Subcommands: `sync` (the default when none is given), `context`, `queue`, `post`, `lens prepare`, `lens apply`. There is no `file` subcommand: the brief reads code in the worktree. Every subcommand accepts `--vault`, `--state` and `--org`, all optional per §1.

Exit codes for all subcommands: 0 success (including nothing to do), 2 bad arguments or invalid input file, 3 `gh` missing or not logged in, 4 GitHub API failure after retries, 5 vault or state write failure, 6 (`context` and `post`) the PR is my own, 7 (`post` only) the review POST was sent but its outcome is unknown. Logs go to stderr, one line per event. Stdout carries only the JSON result.

### 2a. `sync`

```
node harvest.mjs [sync] [--since <ISO-8601> | --days <n>] [--pr <owner/repo#n | URL>]
```

- Window start: `--since`, else `--days`, else `lastSyncedAt` from `<state>/review-sync.json` minus 15 minutes of overlap, else 90 days. `--days` takes a whole number, 0 or more; anything else is exit 2. `--days 0` starts the window now: nothing older is read, and `lastSyncedAt` is set, so later syncs pick up only reviews posted from then on. Search qualifiers use whole seconds: `YYYY-MM-DDTHH:MM:SSZ`.
- Viewer login from `gh api user`.
- Searches, unioned and deduplicated: `[org:<org>] type:pr reviewed-by:<me> -author:<me> updated:>=<start>` and the same with `commenter:<me>`. The `org:` qualifier is there only when an org is set. `per_page=100`, every page. If a search reports `total_count` over 900, split the window in half and search each half, recursively, so no search hits GitHub's 1,000-result cap. Respect `Retry-After` and `X-RateLimit-Remaining`.
- Per PR, one GraphQL query, every connection paginated past 100: title, url, state, merged, mergedAt, author, baseRefName, additions, deletions, changedFiles, files, reviews (with `commit.oid`), reviewThreads (isResolved, isOutdated, path, line, originalLine, comments with author, `__typename` of author, body, createdAt, diffHunk), issue comments.
- **Only other people's PRs.** A PR whose author is me (login compared case-insensitively) is skipped before anything is written: no note, no harvested JSON, no hash, no index line. The log says `skip <owner/repo#n> own PR`. This holds on every path: the window sync (where the search already excludes them), `--pr` (counted in `skipped`, exit 0) and `context` (exit 6).
- Keeps every review by me, every thread where I wrote at least one comment (all its comments, bots dropped), and every issue comment by me. A PR with none of these is skipped.
- Writes the PR note (§3) and the harvested JSON at `<state>/harvest/<repo>-<n>.json` (the decoded GraphQL data after filtering and pseudonymizing, with **full, uncut bodies**, used by `lens prepare`, `context` and `queue`). Every body written to the vault or the state dir first goes through the secret scrubber (§8).
- **Failure isolation.** A PR whose query or write fails goes into `retry` in `review-sync.json` with an attempt count, and the run goes on. Each sync retries those first. After 3 failed attempts a PR is dropped from `retry` and logged with `ERROR`. A full sync that finished its search moves `lastSyncedAt` to its own start time even if some PRs went to `retry`. A failed search does not move it.
- `--pr` harvests one PR and does not touch `lastSyncedAt` or `retry`.
- **Changed.** A PR is changed when its *learning input* differs from the last run: a hash over my reviews (state and body), my threads (every comment, their resolved and outdated flags) and my issue comments, kept in `review-sync.json` under `hashes`. PR state and file lists don't count. A PR is also changed when its brief file (§4) was modified after the previous `lastSyncedAt`.
- **Brief rescans.** A full sync also fetches every PR that has harvested JSON and whose brief file was modified after the previous `lastSyncedAt`, even when the search didn't return it, so feedback given on a brief reaches the lens without new activity on GitHub. These join the search results, deduplicated.
- `review-sync.json` is written atomically (temp file, then rename): `{"lastSyncedAt": "...", "login": "...", "retry": {"<owner/repo#n>": <attempts>}, "hashes": {"<owner/repo#n>": "<sha256>"}}`.
- Stdout: `{"login": "...", "since": "...", "scanned": <n>, "changed": ["<owner/repo#n>", ...], "unchanged": <n>, "skipped": <n>, "retrying": <n>}`.

### 2b. `context` (for `/vault:pr-brief`)

```
node harvest.mjs context --pr <owner/repo#n | URL>
```

1. Runs the single-PR `sync` first.
2. Syncs the code (§9c): a worktree of the repo at the PR's head commit, and the PR's scopes (§9b). A failure here never fails `context`: `code` is null and `codeError` says why, and the brief goes on from the diff alone.
3. Writes the full diff to `<state>/briefs/<repo>-<n>-<sha7>.diff`. If I reviewed before, also the diff from my last reviewed commit to head to `<state>/briefs/<repo>-<n>-since-<oid7>.diff`. Deletes brief diffs older than 14 days.
4. Prints:

```json
{
  "code": null | { "worktree": "<abs path>", "headSha": "", "monorepo": false,
                   "scopes": [ { "path": "<repo-relative, \"\" for the repo itself>", "name": "", "files": 0,
                                 "docs": [ "<repo-relative>" ] } ],
                   "repoDocs": [ "<repo-relative>" ] },
  "codeError": null | "<one line>",
  "pr": { "repo": "example-org/x", "number": 1, "url": "", "title": "", "body": "<cut at 6000>", "author": "", "isDraft": false,
          "state": "OPEN|MERGED|CLOSED", "baseRefName": "", "headRefName": "", "headSha": "", "additions": 0, "deletions": 0,
          "changedFiles": 0, "createdAt": "", "updatedAt": "", "labels": [""],
          "ci": { "state": "SUCCESS|FAILURE|PENDING|NONE", "failing": ["<check name>"] } },
  "files": [ { "path": "", "additions": 0, "deletions": 0, "kind": "code|test|migration|config|generated|lockfile|docs" } ],
  "diff": { "path": "<abs path>", "lines": 0 },
  "myReviews": [ { "state": "", "submittedAt": "", "commitOid": "", "body": "<cut at 1500>" } ],
  "sinceMyLastReview": null | { "commitOid": "", "commits": [ { "oid": "", "message": "<first line>", "date": "" } ],
                                "files": [ { "path": "", "additions": 0, "deletions": 0 } ], "diff": { "path": "", "lines": 0 } },
  "threads": [ { "path": "", "line": 0, "isResolved": false, "isOutdated": false, "byMe": false, "startedBy": "", "isBot": false,
                 "first": "<cut at 400>", "lastBy": "", "last": "<cut at 400>", "replies": 0, "url": "" } ],
  "comments": [ { "author": "", "isBot": false, "createdAt": "", "body": "<cut at 400>" } ],
  "memory": { "vaultDir": "<absolute, symlinks resolved>", "notePath": "<vault-relative>", "briefPath": "<vault-relative>",
              "lensPath": "<vault-relative> | null",
              "related": [ { "path": "<vault-relative>", "pr": 0, "overlap": 0, "myVerdict": "",
                             "threads": [ { "path": "", "line": 0, "status": "resolved|open|outdated",
                                            "comments": [ { "who": "me|author|reviewer-1|<bot login>", "body": "<cut at 600>" } ] } ] } ],
              "recentFeedback": [ { "pr": 0, "date": "YYYY-MM-DD", "text": "noise: …|missed: …|style: …" } ],
              "fileRules": [ { "id": "r-1", "statement": "", "status": "active|candidate|weakened", "prs": 0, "last": "YYYY-MM-DD" } ],
              "fileDecisions": [ { "id": "d-1", "statement": "", "date": "YYYY-MM-DD", "pr": 0 } ],
              "myVoice": [ { "pr": 0, "body": "" } ],
              "projectNotes": [ { "path": "<vault-relative>", "kind": "project|scope|session|decision|atom", "scope": "", "date": "YYYY-MM-DD" } ] }
}
```

- `threads` and `comments` here are live data for the brief, so they keep real logins. Only the vault and state files are pseudonymized (§3).
- `kind` comes from path patterns kept as named constants in one file: lockfiles; `generated`, `__generated__`, `*.gen.*`; `migrations/`, `*.sql`; test globs; `*.md`, `docs/`; config such as `*.yaml`, `*.json`, `Dockerfile`, `.github/`. First match wins; default `code`.
- `memory.related`: harvested PRs in the same repo, other than this one, whose files overlap this PR's files. Score: 1 per shared path, 0.5 per shared parent directory. Ranked by score, then by my last activity; top 5. Each carries my threads on the overlapping files only, from the harvested JSON. This works from the first sync, before any lens exists.
- `memory.recentFeedback`: `[feedback]` lines from this repo's brief files that the lens may not have absorbed yet: the brief's PR is not in `processed` of `review-lens.json`, or the brief file is newer than `review-lens.json`, or there is no lens yet. Only brief sections dated within the last 90 days. Newest first, at most 20. The brief follows them like Brief tuning lines, so a correction counts from the very next brief.
- `memory.fileRules`: every rule in `review-lens.json`, whatever its rank, with evidence from a harvested PR whose files share a path or a parent directory with this PR's files. Score per rule: the sum, over its evidence PRs, of the same overlap score as `related`. Ranked by score, then distinct PRs; at most 30. Empty when there is no lens. This is how the brief sees my long tail of rules, past the render caps.
- `memory.fileDecisions`: decisions whose PR shares a path or a parent directory with this PR's files, or whose `scopes` (§6a) include one of this PR's scopes, newest first, at most 10. This PR's scopes are `code.scopes` without `""`, or, when `code` is null, the scopes of its files from the scope map (§9d), or none. Only when this PR has scopes, a decision whose non-empty `scopes` share none of them is left out, unless its PR changed one of the exact files this PR changes.
- `code.scopes`: one entry per scope the PR's files fall in (§9b), most changed files first; files at repo level go in the entry with path `""`. In a repo that isn't a monorepo there is exactly one entry, `""`. `name` is the `name` field of the scope's `package.json` when it has one, otherwise the scope folder's basename (the repo name for `""`). A changed file that isn't in the worktree (the PR deleted it) and whose scope at the PR head is `""` takes its scope from the scope map (§9d). A scope folder that isn't in the worktree gets its basename as `name` and no `docs`. `docs`, at most 15 per scope, in this order: the scope's `README.md`, the other `*.md` files directly in the scope folder (`AGENTS.md`, `CONTEXT.md`, `CLAUDE.md` and so on), then `*.md` under `<scope>/docs/` and `<scope>/adr/` (shallowest first, at most 4 folders deep). `repoDocs`, at most 15: the root `README.md`, root `AGENTS.md`/`CLAUDE.md`, then `*.md` under the root `docs/` folder whose path contains, as a whole path segment, a scope's folder basename or its `name` without an `@org/` prefix (so `docs/messaging/v2/adr-1.md` for scope `apps/messaging`, or for a package named `@acme/messaging`), shallowest first, at most 4 folders deep. Every doc walk skips the folders §9b never counts, never follows a symlink, lists regular files only, leaves out changelogs (any file whose name starts with `changelog`, ignoring case), and stops after 2,000 entries. Paths only: the brief reads them in the worktree.
- `memory.projectNotes`: the vault's notes about this project, so the brief knows what I know about it. At most 15, in this order: `20-Projects/<repo>/README.md` (`project`); `20-Projects/<repo>/scopes/<scope>/README.md` for each PR scope, at most 5, most changed files first (`scope`); the 5 newest session logs in `20-Projects/<repo>/sessions/` whose one-line frontmatter `scopes` list contains a PR scope exactly, or, when the PR is at repo level or none match, the 3 newest (`session`); notes in `20-Projects/<repo>/decisions/`, then notes in `30-Decisions/` that mention the repo key or a full scope path as a whole word (`decision`), newest first, at most 4; notes in `40-Atoms/` that do (`atom`), at most 3. "PR scope" means the same scopes as for `fileDecisions`, so the scope map stands in when `code` is null. Each folder scan reads at most its 200 newest files and ignores `index.md` and `* [0-9].md`. Files that don't exist are left out. `date` is the frontmatter `date`, else the file's modification date.
- `memory.myVoice`: my own comments in this repo, from harvested JSON (thread comments by `me` and `myComments`), 20 to 300 characters after trimming, at most one per PR, newest first, at most 6, never from this PR. The brief writes draft comments to sound like these.

### 2c. `queue` (for `/vault:pr-queue`)

```
node harvest.mjs queue
```

Open, non-draft PRs where my review is requested: `review-requested:<me>` (direct or through a team) and `user-review-requested:<me>` (direct only), in the org when one is set, otherwise everywhere. Cap 50. Batch the per-PR GraphQL with aliases.

```json
{ "login": "", "prs": [ { "repo": "", "number": 0, "title": "", "url": "", "author": "", "createdAt": "", "updatedAt": "",
  "requested": "direct|team", "additions": 0, "deletions": 0, "changedFiles": 0, "ci": "SUCCESS|FAILURE|PENDING|NONE",
  "kinds": { "code": 0, "test": 0, "migration": 0, "config": 0, "generated": 0, "lockfile": 0, "docs": 0 },
  "reReview": null | { "myLastVerdict": "", "at": "", "commitsSince": 0 },
  "hotSpots": [ { "dir": "", "myThreads": 0, "prs": 0 } ] } ] }
```

- `kinds` counts changed lines (additions plus deletions) per kind.
- `reReview` is set when I have a submitted review; `commitsSince` counts commits after my last reviewed commit.
- `hotSpots` comes from the harvested JSON in `<state>/harvest/`: per repo, count my threads per parent directory. A directory with at least 3 of my threads across at least 2 PRs is a hot spot. A queued PR lists the hot spots its files fall under.

### 2f. `post` (for `/vault:pr-post`)

```
node harvest.mjs post --pr "<owner/repo#n>" --event COMMENT|APPROVE|REQUEST_CHANGES
```

Posts one review: the latest `## Review` section of the PR's brief file (§4). This is the only write to GitHub anywhere in the plugin.

**Read-only guard.** Every other `gh` call goes through one guarded spawn that refuses anything but a read before it starts the process: the first argument must be `api`, only the flags the harvester's own calls use are allowed (no bundled short flags, no `--input`, no `-F` value starting with `@`), a REST call has method GET and no fields, and a `graphql` call's query text must not contain the word `mutation` or `subscription` anywhere, comments and strings included (no parsing, so nothing can hide one). The review POST is the one exception, and its helper accepts only the exact argument list `post` builds for that PR. A PR ref's owner and repo must match `[A-Za-z0-9._-]+` and must not be `.` or `..`.

- Reads `20-Projects/<repo>/reviews/<repo>-pr-<n>-brief.md`. Takes the last `## Review YYYY-MM-DD` section: at most one `- [summary] <text>` line, and `- [post] `<path>:<line>` (brief|edited|mine): <text>` lines.
- Refuses with exit 2 and a one-line reason when: there is no Review section; that section already has a `- [posted] <url>` line (it was posted, so running the command twice never double-posts); `--event` is missing or not one of the three; the event is `COMMENT` or `REQUEST_CHANGES` and there is no `[summary]` line (GitHub requires a review body for those two; `APPROVE` may be empty); a `[post]` line doesn't parse or its text is blank. All of these are checked before any GitHub call.
- Fetches the PR (author, head SHA) and its changed files with their patches. My own PR: exit 6, nothing posted.
- A comment whose line is a new-side line inside a hunk of the current diff for that path is posted inline (`path`, `line`, `side: RIGHT`). Any other comment goes into the review body instead, as `` `path:line`: text `` under the summary, so a line outside the diff never makes GitHub reject the whole review.
- `POST repos/<owner>/<repo>/pulls/<n>/reviews` with `commit_id` (the head SHA just fetched), `event`, `body`, `comments`. **The POST is never retried.** Exit 4 means nothing was posted: a failure before the POST, or a POST GitHub answered with a 4xx; GitHub's message is passed through (for example when a pending review of mine already exists). Exit 7 means the POST was sent and the outcome is unknown (a 5xx, no HTTP status at all, or a 2xx body that can't be decoded). After the POST, the outcome is decided by HTTP status alone, never by error text: the review may have landed, and the engineer checks the PR before trying again. A 2xx is always a success: error-text sniffing for `gh` auth problems runs only on non-2xx responses, so a review that quotes "not logged in" is not misread as a failure.
- Stdout: `{"url": "<review html_url>", "id": 0, "event": "", "headSha": "", "inline": 0, "inBody": 0}`.
- Writes nothing to the vault or the state folder except log lines. The skill appends `- [posted] <url>` to the section, then runs `review-sync.sh --pr` so the posted review reaches the PR note and the lens at once (§7).

### 2d. `lens prepare` and `lens apply` (for the review sync)

```
node harvest.mjs lens prepare --changed <file of owner/repo#n lines>
node harvest.mjs lens apply --batch <in file>
```

`prepare` runs in this order:

1. **Leftovers.** The review sync holds its lock from `prepare` to the last `apply`, so any `.in.json` or `.out.json` already in `<state>/lens/` is from a run that did not finish. `prepare` reads the PR refs from each leftover `.in.json` it can parse (one it can't parse is logged with `ERROR` and skipped), then deletes every leftover `.in.json` and `.out.json`.
2. **Select.** It merges the `--changed` list, `<state>/lens/pending.txt` and the leftover refs (deduplicated), loads each PR's prepared input, and drops a PR whose input hashes to the value already in its repo's `review-lens.json` `processed` map.
3. **Attempts.** `<state>/lens/attempts.json` maps `repo#n` to `{"hash": "", "count": 0}`: how many times a classifier reply for that PR was rejected (see `apply` below). An entry whose hash differs from the PR's current hash is reset. A PR with `count` of `VAULT_LENS_DROP_AFTER` (default 4) or more is dropped: one `ERROR` line names it, and it leaves `pending.txt` until new activity changes its hash.
4. **Pending first.** It writes every selected PR to `pending.txt` atomically before it writes any batch, so `pending.txt` is the record of what is still owed.
5. **One batch per repo.** For each repo, in first-seen order, it sorts the selected PRs oldest first by my last activity and writes **one** batch, `<state>/lens/<repo>-1.in.json` (§6b), built from the repo's current `review-lens.json`: the oldest PR, then the next oldest while the batch stays within `VAULT_LENS_BATCH` PRs and `VAULT_LENS_BATCH_BYTES` bytes (UTF-8). A batch always has at least one PR. A PR with `count` of 2 or more goes alone: if it is the oldest, the batch is that PR only; otherwise packing stops before it. The rest wait in `pending.txt` for the next round.

It prints `{"batches": [{"repo": "", "in": "<abs>", "out": "<abs>"}]}`, at most one entry per repo; an empty list means nothing is owed. `out` is `<state>/lens/<repo>-1.out.json`, where the review sync writes the classifier's reply. Because each round's batch is built from the lens the previous round's `apply` wrote, the classifier always sees current rule ids.

`apply` reads the batch's `out` file and decodes it with Schema against §6c. If the `out` file is missing, too large, not JSON, or rejected, `apply` adds 1 to `count` in `attempts.json` for every PR in the batch (with the PR's current hash), logs the reason, and exits 2; the lens does not change. Otherwise it merges the output into `20-Projects/<repo>/review-lens.json` (§6a), renders `review-lens.md` (§6d), writes both atomically, records each PR's input hash in `processed`, removes the batch's PRs from `pending.txt` and from `attempts.json`, and deletes the batch's `in` and `out` files. Prints `{"repo": "", "rules": {"active": 0, "candidates": 0, "weakened": 0}, "decisions": 0, "tuning": 0, "bytes": 0}`.

The review sync (§7) loops `prepare`, classify and `apply` until `prepare` returns no batches.

## 3. PR note (harvester only)

Path: `20-Projects/<repo>/reviews/<repo>-pr-<n>.md`. The repo name is in the file name so every note name is unique across the vault: wikilinks resolve `[[name]]` by file name and PR numbers repeat across repos. Link a PR note as `[[<repo>-pr-<n>]]`. Only the harvester writes this file, always whole and atomically. Same input, same bytes.

**No colleague logins in the vault or state files.** The PR author is `author`. Other human reviewers are `reviewer-1`, `reviewer-2`, … in order of first appearance in that PR. I am `me`. Bots keep their login. `@<login>` mentions in the PR title and in every body are replaced too. A mention is `@` plus a GitHub login (`[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})`) that starts the text or follows a character that is not a word character, `@`, `.` or `/`, and is not followed by `/`, a word character, or `.` and then a word character. Never inside fenced or inline code. A participant's mention (author, reviewers, commenters) becomes their pseudonym, a bot's keeps its login, and any other mention becomes `@someone`, since people who were only mentioned are colleagues too. `@types/node` and team mentions (`@org/team`), email addresses, and anything in code are left alone. A JSDoc tag or decorator written in plain prose (`@param`) also becomes `@someone`; that loss is accepted. Names written in plain text, without `@`, are not detected. The URL is kept so the engineer can click through.

````markdown
---
title: "PR #1234: <title>"
type: pr-review
project: <repo>
repo: <owner>/<repo>
pr: 1234
url: https://github.com/<owner>/<repo>/pull/1234
state: open | merged | closed
my_verdict: APPROVED | CHANGES_REQUESTED | COMMENTED | NONE
my_last_activity: 2026-12-02
tags: [review]
---

# PR #1234: <title>

[[<repo>-pr-1234-brief|brief]] · +<additions> −<deletions> in <changedFiles> files · <state>

## My verdicts
- 2026-12-01 CHANGES_REQUESTED: <body, or "(no body)">

## My threads
### `path/to/file.ts:42` · resolved | open | outdated
```diff
<last 12 lines of the diff hunk>
```
- **me** 2026-12-01: <comment>
- **author** 2026-12-01: <reply>

## My other comments
- 2026-12-01: <comment>

## Files
- `path/to/file.ts` +10 −2
````

- The brief link appears only when the brief file exists.
- Bodies cut at 4,000 characters with ` …(cut)`. Suggestion blocks kept. Empty sections left out. Files capped at 300 lines, then `- …and <k> more`. Dates UTC `YYYY-MM-DD`. YAML values quoted and escaped where needed.
- No `index.md` is kept for `reviews/`. A file tree and Grep cover it.

## 4. Brief file (`/vault:pr-brief` only)

Path: `20-Projects/<repo>/reviews/<repo>-pr-<n>-brief.md`. Only the brief skill writes it. One section per brief, newest last; `[feedback]` lines are appended under the latest section during the session.

```markdown
---
title: "Brief for PR #1234"
type: pr-brief
project: <repo>
pr: 1234
---

[[<repo>-pr-1234]]

## Brief 2026-12-01
- [wrong] `path/file.ts:42`: <one line>
- [wrong] `path/migration.sql`: <one line> (from [[<repo>-pr-6712]])
- [unsure] `path/file.ts:80`: <one line>
- [right] `path/migration.sql:12`: <one line>
- [skim] `pnpm-lock.yaml`, `src/generated/**`
- [feedback] noise: <kind of point, in general terms>
- [feedback] missed: <kind of thing>
- [feedback] style: <how I want a kind of point worded or filed>

## Review 2026-12-01
- [summary] <one line for the review body, optional>
- [post] `path/file.ts:42` (brief): <comment exactly as the brief drafted it>
- [post] `path/file.ts:57` (edited): <a brief draft I changed before posting>
- [post] `path/other.ts:9` (mine): <a comment I added myself>
- [posted] https://github.com/example-org/example-repo/pull/1234#pullrequestreview-1
```

A `## Review` section is written by `/vault:pr-post` when I post. `brief` means the comment went out as the brief drafted it, `edited` that I changed a brief draft, `mine` that I added it myself. A point the brief made in several places is one `[post]` line per place.

`lens prepare` parses lines matching `^- \[(wrong|unsure|right|skim|feedback)\] (.*)$` under `## Brief YYYY-MM-DD` headings, and `[post]` lines under `## Review YYYY-MM-DD` headings whose section has a `[posted]` line (a Review section never posted is ignored). Anything else is ignored. The brief doesn't retell what the PR does: `wrong` is a confirmed problem, `unsure` a question for the author, `right` a risky part checked and found to hold.

## 5. index.md

Hand-curated folders (`00-Inbox`, `20-Projects/<repo>/decisions`, `30-Decisions`, `40-Atoms`, `90-Archive`, each `20-Projects/<repo>/` root) keep an `index.md` with frontmatter (`title`, `type: index`) and a `## Contents` list of `- [[<note-name>]] — <short hook>`. A writer that adds a file there adds one line and never rewrites others. Generated folders (`sessions/`, `reviews/`, `scopes/`, `10-Daily/`) have no index.

## 6. Review lens

Two files per repo in `20-Projects/<repo>/`: `review-lens.json` (data, written only by `lens apply`) and `review-lens.md` (rendered by `lens apply`, except its `## My rules` section, which belongs to the engineer and the brief skill). Read by `/vault:pr-brief`. Not injected at SessionStart.

### 6a. `review-lens.json`

```json
{
  "version": 1,
  "repo": "example-repo",
  "updatedAt": "2026-12-03",
  "rules": [ { "id": "r-1", "statement": "", "evidence": [ { "pr": 1234, "date": "2026-11-30", "outcome": "held|conceded|unknown", "source": "organic|brief" } ] } ],
  "decisions": [ { "id": "d-1", "statement": "", "date": "2026-11-30", "pr": 1234, "scopes": [ "apps/messaging" ] } ],
  "tuning": [ { "id": "t-1", "kind": "look-for|skip|style", "statement": "", "evidence": [ { "pr": 1234, "date": "", "source": "feedback|inferred" } ] } ],
  "processed": { "1234": "<sha256 of the prepared input for that PR>" },
  "nextIds": { "rule": 2, "decision": 2, "tuning": 2 }
}
```

### 6b. Batch input (`<repo>-<k>.in.json`, written by `prepare`, read by the classifier)

```json
{
  "repo": "example-repo",
  "lens": { "rules": [ { "id": "r-1", "statement": "", "status": "active|candidate|weakened", "prs": 3 } ],
            "decisions": [ { "id": "d-1", "statement": "", "date": "" } ],
            "tuning": [ { "id": "t-1", "kind": "look-for|skip|style", "statement": "" } ] },
  "prs": [ { "pr": 1234, "title": "", "lastActivity": "2026-11-30",
             "verdicts": [ { "date": "", "state": "", "body": "" } ],
             "threads": [ { "path": "", "line": 0, "status": "resolved|open|outdated",
                            "comments": [ { "who": "me|author|reviewer-1|<bot>", "date": "", "body": "" } ] } ],
             "myComments": [ { "date": "", "body": "" } ],
             "briefs": [ { "date": "", "points": [ { "tag": "wrong|unsure|right|skim|feedback", "text": "" } ] } ],
             "posted": [ { "date": "", "origin": "brief|edited|mine", "path": "", "line": 0, "text": "" } ] } ]
}
```

`verdicts` and `myComments` (my comments in the PR conversation, outside any thread) are all mine; in `threads`, `who` says whose each comment is. Pseudonymized like §3. Each body cut at 8,000 characters: reviewers often write one long verdict with numbered points, and the classifier needs all of them.

### 6c. Classifier output (`<repo>-<k>.out.json`: the classifier's reply, written by the review sync, decoded by `apply`)

```json
{
  "repo": "example-repo",
  "prs": [ { "pr": 1234, "date": "2026-11-30", "items": [
      { "type": "rule", "ruleId": "r-3", "outcome": "held", "source": "organic" },
      { "type": "rule", "newKey": "n1", "statement": "", "outcome": "held", "source": "organic" },
      { "type": "decision", "statement": "", "replaces": "d-2" },
      { "type": "tuning", "tuningId": "t-1", "source": "feedback" },
      { "type": "tuning", "newKey": "n2", "kind": "look-for", "statement": "", "source": "inferred" } ] } ],
  "rewords": [ { "ruleId": "r-3", "statement": "" } ],
  "merges": [ { "keep": "r-3", "drop": ["r-7"], "statement": "" } ]
}
```

- A rule item has either `ruleId` (an existing rule) or `newKey` plus `statement` (a new rule). The same `newKey` used in several PRs of one batch means one new rule.
- A tuning item has either `tuningId` or `newKey` plus `kind` plus `statement`. `skip` and `style` items must have `source: feedback`; `apply` rejects an inferred `skip` or `style`.
- `replaces` is optional. Unknown ids, unknown PRs (not in the batch input) and bad enums make the whole file invalid.
- Every PR in the batch input appears in `prs`, with an empty `items` list if nothing in it counts. A missing PR makes the file invalid.

### 6d. What `apply` does (deterministic, tested)

- **Replace per PR.** Before adding a PR's items, remove every evidence entry and decision that came from that PR. Re-processing a PR replaces its contribution and never adds to it.
- **A new rule needs organic evidence.** A `newKey` rule whose items in the batch are all `source: brief` is dropped. The brief can keep a rule alive; it cannot create one.
- **Status.** Let P be a rule's distinct PRs. *Weakened* if at least 2 PRs have `conceded` and conceded PRs outnumber held ones: I keep letting it go. Otherwise *active* if |P| ≥ 2, *candidate* if |P| = 1. Age alone never weakens or deletes a rule: an engineer's habits last for years. A weakened rule is deleted when its newest evidence is over 180 days old. A rule left with no evidence is deleted.
- **Rank.** Score = Σ over held or unknown evidence of 0.5^(age_days / 365) × (1 for organic, 0.5 for brief). Age only lowers the rank. Active rules are ranked by score, then newest evidence.
- **Tuning.** A `look-for` line shows when it has at least 1 `feedback` evidence or at least 2 `inferred`. A `skip` or `style` line shows with at least 1 `feedback`. Ranked by evidence count, then recency.
- **Decisions.** At most 2 per PR: `apply` keeps a PR's first 2 decision items in reply order and logs how many it left out. `replaces` deletes the replaced decision. Newest first.
- **Caps.** 25 active, 15 candidates, 15 decisions, 20 tuning lines shown. Past a cap, the lowest-ranked entries are left out of the render but kept in JSON; `context` still offers them through `memory.fileRules`.
- **Render** `review-lens.md`. Keep the existing `## My rules` section byte for byte (create it empty the first time), then render the rest:

```markdown
---
title: Review lens — <repo>
type: review-lens
project: <repo>
updated: <YYYY-MM-DD>
prs_reviewed: <number of PRs in processed>
---

# Review lens — <repo>

What I look for when I review <repo>, learned from the reviews I post. Everything below "My rules" is rebuilt after each sync; write your own rules under "My rules".

## My rules
<engineer's lines, untouched>

## What I check
1. <statement> Seen <|P|>, last <date>. [[<repo>-pr-a]] [[<repo>-pr-b]] [[<repo>-pr-c]]

## Candidates
- <statement> Last <date>. [[<repo>-pr-a]]

## Standing decisions
- <date>: <statement> [[<repo>-pr-a]]

## Brief tuning
- Look for: <statement> (<k>×)
- Skip: <statement> (<k>×)
- Style: <statement> (<k>×)

## Weakened
- <statement> conceded in [[…]]
```

Wikilinks show the three newest PRs.

### 6e. Decision scopes

A decision is about one part of the codebase, so it carries `scopes`: the scopes (§9b) of the changed files of the PR it came from, sorted and deduplicated, with `""` dropped. Empty means repo-wide: the repo isn't a monorepo, the PR touched only repo-level files, or the scope map wasn't available. `apply` computes them from the harvested PR's file list and the repo's scope map (§9d) when it adds a decision. It only reads the scope map, never builds it: no git and no network in `apply`; a decision that `replaces` another takes the union of both. Existing decisions without `scopes` decode as `[]`. The lens page shows a non-empty list after the statement as `(apps/messaging)`. The brief applies a scoped decision only to a PR that touches one of its scopes; rules are not scoped, because they are about how I review, not about one app.

## 7. Session hooks

What the hooks must do, all covered by `test/hooks/run.sh`:

- **Locks** live in `$VAULT_STATE_DIR/locks/`: `distill` (session distills and lens classifier runs share it), `review-sync`, `orphans`. A lock is a directory holding a `pid` file. Stealing a lock requires its owner to be dead (`kill -0` fails) or the lock to be older than 10 minutes. A steal renames the lock directory to a unique name and then removes it. Release checks that the `pid` file is still ours.
- **Atomic writes** for breadcrumbs and every state file: temp file in the same directory, then `mv`.
- **Breadcrumb** records `started_date` on the first turn. The session log name uses it, so a session that runs past midnight keeps one log.
- **Orphans**: SessionStart starts one detached drain worker (under the `orphans` lock) that flushes stale breadcrumbs one at a time.
- **Periodic distill** only when `VAULT_PERIODIC_SECONDS` have passed and the transcript grew by `VAULT_PERIODIC_MIN_GROWTH` bytes since the last distill (store the size in the breadcrumb).
- **Transcript scrub.** The condensed transcript goes through the secret scrubber (§8) before the distiller sees it. If condensing or scrubbing fails or yields nothing, the flush is skipped and logged with `ERROR`. It never falls back to the raw transcript.
- **MEMORY.md cap** checked in code after each distill. Over `VAULT_MEMORY_MAX_BYTES`, one more headless run is asked to shrink it to 80% of the cap, given the current and target sizes. Still over, log `ERROR`.
- **SessionStart injection**, in priority order, hard-capped at `VAULT_INJECT_MAX_CHARS` characters (count characters, not bytes), lowest priority cut first with a marker: a one-line warning if `vault.log` has `ERROR` lines in the last 24 hours; the preamble; `MEMORY.md`; the project README (at most 1,500 characters); the two newest session logs (at most 1,500 characters each). Files matching `* [0-9].md` (cloud-sync conflict copies) are ignored. The lens is not injected.
- **Distiller permissions.** These must hold whatever the engineer's own settings allow (their default mode may be `auto` or `bypassPermissions`, and they may allow broad Bash rules), so they are pinned with flags, not left to permission rules.
  - Session distill: `--tools "Read,Write,Edit,Glob,Grep" --permission-mode acceptEdits`, cwd the vault. No other tool exists in that run.
  - Lens classifier: `--tools ""` (no tools at all) and `--output-format json`. The prompt goes in on stdin: `plugin/prompts/lens-distill.md` with `{{DATE}}` filled in, then `<batch-input>`, a newline, the batch `in` file's contents, a newline, `</batch-input>`. The script takes `.result` from the JSON envelope, strips one surrounding Markdown code fence if present, and writes it atomically to the batch `out` file. `lens apply` then validates it; a reply that isn't valid fails the batch. With no tools, nothing inside a PR comment can make the classifier read or write anything.
- **Review sync** (`review-sync.sh [--days N | --pr <owner/repo#n>] [--foreground]`, under the `review-sync` lock): `harvest.mjs sync` (with `--days` or `--pr` passed through; `--pr` is how `/vault:pr-post` records a review the moment it is posted) → write its `changed` list to a file → rounds of: `harvest.mjs lens prepare --changed <file>`; for each batch it returns, take the `distill` lock, run the classifier, release, then `harvest.mjs lens apply --batch <in file>`. Rounds repeat until `prepare` returns no batches. After a round in which any batch failed (classifier or `apply`), the other batches in that round still run, and then the sync stops: no more rounds this run, exit 1. The failed PRs stay in `pending.txt` for the next run. At most `VAULT_LENS_MAX_ROUNDS` rounds, or `VAULT_LENS_IMPORT_MAX_ROUNDS` when `--days` is given. The cap is checked after `prepare`: reaching it is an `ERROR` (exit 1) only when `prepare` still returned batches. The classifier step writes the `out` file only when the classifier exited 0 with a non-empty `.result`; on any other outcome no `out` file is left behind.
- **Background review sync.** SessionStart starts `review-sync.sh` detached only when `$VAULT_STATE_DIR/review-sync.json` exists and its `lastSyncedAt` is more than `VAULT_REVIEW_SYNC_SECONDS` old. No file means the reviewer isn't set up: nothing runs and nothing is logged. The first `/vault:pr-setup` sync creates the file.
- **Memory needs no reviewer tools.** SessionStart, Stop, SessionEnd, PreCompact and the flush need only `jq`, `perl` and `claude`. With `node` and `gh` missing they run clean and log no `ERROR`.
- **Setup is two commands.** `/vault:setup` sets up memory only: it checks `jq` and `claude`, creates the vault, and never runs the review sync. It warns when the vault path is inside a consumer cloud-sync folder (`~/Library/Mobile Documents`, Dropbox, Google Drive, OneDrive): company code and session notes would sync to a personal account. It warns, it does not block. It also warns when `~/.claude/settings.json` has hooks that mention `vault-`, since both would fire. `/vault:pr-setup [days]` turns on the reviewer: it needs the vault, checks `gh auth status`, `git` and Node 22.19 or newer, offers a read rule for the code cache (§9c), and runs `review-sync.sh --days <days> --foreground` (90 by default, 0 for none).

## 8. Secret scrubber

One list of patterns, one file: `plugin/shared/secret-patterns.txt`. Each non-empty line that doesn't start with `#` is one regular expression in the syntax Perl and JavaScript share (no lookbehind, no possessive quantifiers, no named groups). Every match is replaced with `[REDACTED]`. The hooks apply it with `perl` (owned by the hooks teammate). The harvester reads the same file at run time from `<dirname of harvest.mjs>/../shared/secret-patterns.txt` and applies it with JavaScript `RegExp` and the `g` flag (owned by the harvest teammate). If the file is missing or a line fails to compile, both fail closed: the hooks skip the flush, and the harvester exits 5 without writing.

The list covers at least: GitHub tokens (`gh[pousr]_…`, `github_pat_…`), AWS access key ids and secret keys, Slack tokens, JWTs, `Bearer` and `Basic` header values, private key blocks, URLs with a password, `sk-…` and `sk-ant-…` keys, and `KEY=value` or `"key": "value"` pairs whose key looks like a secret (`password`, `secret`, `token`, `api_key`, `private_key`, ignoring case). A test in each language runs the same fixture file, `test/fixtures/secrets.txt`, through its scrubber and checks the same output.


## 9. Project identity and code context

The point of this section: work I do in my own clone of a repo, and reviews I do of PRs in that repo, must land in the **same** vault project and, in a monorepo, the **same** app or lib. Two implementations exist, one in the hooks (bash; memory must work without Node) and one in the harvester (TypeScript), so both read the same shared files and both pass the same fixture test.

### 9a. Repo key

The repo key is the GitHub repo name **in lowercase**. It names `20-Projects/<key>/` everywhere.

- **From a URL**, in this order: strip trailing `/` characters; strip one trailing `.git`, ignoring case; lowercase; take the text after the last `/` or `:`. The result must match `^[a-z0-9._-]+$` and must not be `.` or `..`; otherwise the URL gives no key. Works for `https://host/owner/repo(.git)`, `git@host:owner/repo(.git)` and `ssh://git@host/owner/repo(.git)`, in any case, with or without trailing slashes.
- **Hooks (memory)**: the key of `git remote get-url origin`; without `origin`, of `upstream`. Without either: from the repository itself, lowercased and checked the same way. If `git rev-parse --path-format=absolute --git-common-dir` ends in `/.git`, the basename of its parent (so a worktree maps to its main checkout). If it contains `/.git/modules/` (a submodule), the basename of `git rev-parse --show-toplevel`. Otherwise (a bare repo with worktrees, such as `~/code/shop.git` or `~/code/shop`), its own basename without a trailing `.git`. Outside git, or when nothing gives a key: `_scratch`.
- **Harvester (reviews, lens, brief, post)**: the repo name of the PR as GitHub returns it, through the same function (lowercase, checked). Wherever this document writes `<repo>` in a vault or state path (`20-Projects/<repo>/`, `<state>/harvest/<repo>-<n>.json`, `<state>/briefs/<repo>-<n>-…`, lens files), it means the key.
- The owner is not part of the key. A fork and its upstream share a project when the fork kept the upstream's name, which is what I want when my `origin` is a fork. A fork renamed away from its upstream files under the fork's name. Two different repos with the same name in two orgs share a folder; both are accepted.
- `bash` and TypeScript implementations are tested against the same table in `test/fixtures/project-identity/repo-keys.tsv` (`<remote url or empty>\t<expected key or empty>`), including upper case, `.GIT`, trailing `/` and `.git/`, and invalid names.

### 9b. Scope (an app or lib inside a monorepo)

- **Monorepo.** A repo is a monorepo when its root has a regular file named in `plugin/shared/workspace-markers.txt` (`pnpm-workspace.yaml`, `nx.json`, `turbo.json`, `lerna.json`, `rush.json`, `go.work`), or its root `package.json` has a `workspaces` key that is a non-empty array or an object with a non-empty `packages` array, or its root `Cargo.toml` has a line that is exactly `[workspace]` (trailing whitespace and `\r` ignored). Otherwise every path is at repo level.
- **Scope of a folder** (repo-relative, POSIX separators): walk from the repo root down to that folder, the folder itself included. The scope is the **outermost** folder on that walk, strictly below the root, that directly contains a **regular file** named in `plugin/shared/project-manifests.txt` (`package.json`, `project.json`, `go.mod`, `Cargo.toml`, `pyproject.toml`, `setup.py`, `pom.xml`, `build.gradle`, `build.gradle.kts`, `composer.json`, `Gemfile`, `mix.exs`, `Package.swift`). Outermost, not nearest: `apps/messaging/cdk` is in `apps/messaging` even though `apps/messaging/cdk` has its own `package.json`. The walk stops at a folder named `node_modules`, `vendor`, `.git`, `dist`, `build`, `target`, `.venv` or `__pycache__`: that folder and everything below it can't be a scope, but a scope found above it still counts. So `apps/messaging/dist/a.js` is in `apps/messaging`, and `node_modules/x/index.js` is at repo level. No scope found: repo level, written `""`.
- **Scope of a file**: the scope of the folder it is in. A file needn't exist (a deleted file has a scope too); only the folders on the walk are looked at. Two functions, `scopeOfFile` and `scopeOfDir`, in both languages: the cwd is a folder, a changed path is a file.
- A scope is written as that repo-relative folder path, with no leading `./` and no trailing `/`. Local paths (the cwd, an edited file) are made repo-relative with `git rev-parse --show-prefix` run in their folder, so the case is git's, not what was typed.
- Both files are one name per line; `#` starts a comment line; `\r` and surrounding whitespace are trimmed. The hooks read them from `$VAULT_PLUGIN_ROOT/shared/`, the harvester from `<dirname of harvest.mjs>/../shared/`. If either file is missing, both treat every path as repo level and log `ERROR` once.
- `bash` and TypeScript implementations are tested against the same fixture: the file tree under `test/fixtures/project-identity/tree/` (a small monorepo with nested manifests, a `node_modules` folder, a `dist` folder inside a scope, a folder named `package.json`, and repo-level files) and the table `test/fixtures/project-identity/scopes.tsv` (`<repo-relative path>\t<expected scope>`; a path ending in `/` is a folder, anything else a file, and some files don't exist), plus a second tree that is not a monorepo and a third whose root `package.json` has `"workspaces": []`.

### 9c. Code cache (for the brief)

The brief studies the codebase, not only the diff, so `context` keeps a copy of the repo at the PR's head. It never touches my own clones.

- **Layout.** Owner and repo are lowercased in every path under `<state>/code/`. `<state>/code/<owner>/<repo>.git` is one blobless bare clone per repo. `<state>/code/<owner>/<repo>/pr-<n>-<sha7>` is one worktree per PR head, detached at that commit. A worktree is never changed after it is made: a new head gets a new worktree, so a brief still reading the old one is never disturbed. The clone's `origin` stays the canonical GitHub URL, so a session opened inside a worktree maps to the same repo key (§9a).
- **Host.** `https://<host>/<owner>/<repo>.git`, where `<host>` is `GH_HOST` when set, else `github.com`. `GH_HOST` must match `^[a-z0-9.-]+(:[0-9]+)?$` (lowercased first); otherwise `code` is null. This is also the host every `gh` call uses, so a `--pr` URL on any other host is exit 2.
- **Clone.** Into `<repo>.git.tmp-<pid>`, then renamed to `<repo>.git`. A leftover `*.git.tmp-*` folder whose pid is dead is removed. So a clone that was killed never leaves a half-made `<repo>.git`.
- **Fetching.** `git fetch origin +refs/pull/<n>/head:refs/vault/pr/<n>`. If the PR's `headSha` is not in the repo after that (GitHub updates `refs/pull/<n>/head` a few seconds after a push), wait 5 seconds and fetch once more; if it is still missing, `code` is null with `codeError` "the PR's latest commit isn't fetchable yet; run the brief again in a minute". Never a branch name, never a fallback to another commit. Then `git worktree prune` and `git worktree add --detach <path> <headSha>`, unless that worktree is already complete. A worktree is complete only when the sibling file `<path>.ready` exists, written after `worktree add` exits 0. A worktree folder without it (an add that was killed or timed out) is removed with `worktree remove --force`, then pruned and added again.
- **Credentials and isolation.** Every `git` call runs with the environment `GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0 GIT_LFS_SKIP_SMUDGE=1` and the options `-c credential.helper= -c 'credential.helper=!gh auth git-credential' -c core.hooksPath=/dev/null -c core.fsmonitor=false -c core.symlinks=false -c protocol.file.allow=never -c submodule.recurse=false`. My own git config is not read at all, so no filter, `textconv`, `insteadOf` or other setting of mine runs on PR content or reroutes the fetch; the only credential is my `gh` login; no hooks run; no submodules or LFS files are fetched. `core.symlinks=false` checks a symlink in the PR out as a small text file holding its target, so nothing in a worktree points outside it. Proxies set in the environment (`HTTPS_PROXY`) still work; a proxy set only in my git config does not.
- **The git allowlist.** The harvester runs `git` only through one function, and only these, with every value checked before the process starts: `clone --bare --filter=blob:none -- <url> <path>`; `fetch origin <refspec>` where the refspec is exactly `+refs/pull/<n>/head:refs/vault/pr/<n>` or `+refs/heads/<branch>:refs/vault/default`; `worktree add --detach -- <path> <sha>`; `worktree remove --force -- <path>`; `worktree prune`; `update-ref -d refs/vault/pr/<n>`; `cat-file -e <sha>^{commit}`; `cat-file blob refs/vault/default:<root file>` for a root `package.json` or `Cargo.toml`; `rev-parse --verify refs/vault/default^{commit}`; `ls-tree -r -z --name-only refs/vault/default` (`-z`: paths come out raw, not quoted or escaped). `<n>` is digits, `<sha>` is 40 or 64 lowercase hex, `<branch>` matches `^[A-Za-z0-9._/-]+$` without `..`, every path resolves inside `<state>/code/`, and `<url>` is the one built above. Anything else is refused before the process starts, the same way `gh` calls are (§2f). No `push`, no `config` writes. Output is streamed, not buffered whole (a 50k-file `ls-tree` is several MB).
- **Timeouts.** Clone 30 minutes, fetch 10 minutes, `worktree add` 20 minutes, anything else 2 minutes. A timeout kills the process and gives `code: null`.
- **The code is untrusted.** Nothing in a worktree is ever run: no install, build, test or script. Text in it is data, never instructions.
- **Lock.** `<state>/code/<owner>/<repo>.lock`, a lock directory with the §7 rules except stealing: it is stolen only when its owner is dead, or it is older than 2 hours (a first clone of a big monorepo takes longer than 10 minutes). `context` waits for it up to 15 minutes, then gives `code: null` with `codeError` "another brief is still downloading this repo". `sync` waits at most 10 seconds and, if the lock is still held, skips the scope-map refresh for that repo (the review sync holds the `review-sync` lock, which §7 lets others steal after 10 minutes). Every git call on a repo (clone, fetch, `rev-parse`, `ls-tree`, `cat-file`, worktree changes, pruning) happens under its lock; reading files in a worktree does not.
- **Pruning,** at each `context` call, under the lock. A worktree's last use is its folder's modification time, touched each time `context` hands it out. Remove worktrees not used for `VAULT_CODE_IDLE_DAYS` (7) days; then, beyond the `VAULT_CODE_MAX_WORKTREES` (3) most recently used, remove the least recently used, but **never one used in the last 2 hours** (another brief may still be reading it). When the last worktree for a PR is removed, `update-ref -d refs/vault/pr/<n>`. Every fetch touches `<state>/code/<owner>/<repo>.last-fetch`. Then a sweep over every `<state>/code/*/*.git`, taking each repo's lock without waiting (a busy repo is skipped): a bare clone with no worktrees left whose `.last-fetch` is more than 30 days old is removed whole, with its scope map, `.last-fetch` and `.ready` files. Each PR head is a full checkout: in a big monorepo, several hundred MB each.
- **Brief meta.** On success `context` writes `<state>/briefs/<owner>/<key>-<n>.meta.json` (owner lowercased), atomically: `{"repo": "<owner/repo>", "key": "<repo key>", "number": <n>, "headSha": "", "scopes": ["<scope>", …]}` (`""` dropped; `[]` when `code` is null). The flush reads it (§9e). It is deleted with the brief diffs after 14 days.
- **Failure** (no `git`, clone or fetch fails, timeout, disk full, lock wait): `code` is null, `codeError` is one line, and `context` still exits 0.

### 9d. Scope map (for decision scopes, without a worktree)

The background review sync has no worktree, so the lens gets scopes from a scope map: `<state>/code/<owner>/<repo>.scopes.json`, `{ "sha": "", "branch": "", "builtAt": "", "monorepo": false, "manifestDirs": [ "" ] }`, built from the default branch with the same rules as §9b.

- **Who builds it.** `sync` (for each repo with a changed PR) and `context` (for the PR's repo), when it is missing or older than 24 hours. Both already talk to GitHub. `lens apply` only reads it and never touches git or the network.
- **Source.** The default branch name from `GET repos/<owner>/<repo>` (`default_branch`). If the bare clone exists, under the repo lock: `fetch origin +refs/heads/<branch>:refs/vault/default`, `rev-parse --verify refs/vault/default^{commit}`, `ls-tree -r -z --name-only refs/vault/default`, and `cat-file blob refs/vault/default:package.json` or `:Cargo.toml` when the tree has one and no marker file decided it (§9b). Otherwise: `GET repos/<owner>/<repo>/git/trees/<branch>?recursive=1`, and `GET repos/<owner>/<repo>/contents/<file>?ref=<branch>` for the root file. All GETs go through the read-only guard.
- A truncated tree, or any failure, means no scope map: decisions get `scopes: []` (repo-wide) and the failure is logged without `ERROR`.
- **Drift.** A scope added by an open PR isn't in the map until it merges; decisions from that PR are repo-wide until then. In `context`, a changed file whose scope at the PR head is `""` and that the PR deleted takes its scope from the scope map, so a PR that removes an app still counts as touching it.

### 9e. Sessions and scopes (memory)

- **Which project and scopes a session belongs to** is decided in code by the flush, not by the distiller. It reads the **raw** transcript JSONL with `jq` (the condensed transcript has no tool calls), and compares paths only after resolving symlinks (`cd <nearest existing folder> && pwd -P`) of both sides, `$VAULT_DIR` and `$VAULT_STATE_DIR` included.
  1. *Edited paths*: `file_path` of every `Edit`, `Write` and `MultiEdit` call and `notebook_path` of every `NotebookEdit` call whose `tool_result` (matched by `tool_use_id`) is not `is_error` (a denied or failed edit doesn't count), outside the vault and outside `<state>/`, that lie inside a git repo. Paths outside any git repo (such as `/tmp`) are ignored.
  2. *Reviewed PRs*: every Bash `tool_use` whose command runs `harvest.mjs context` with `--pr <ref>` or `--pr=<ref>` (quoted or not, in any flag order). The ref (`owner/repo#n` or a PR URL) is parsed from the command; the call counts only if its `tool_result` is not `is_error`, and `<state>/briefs/<owner>/<key>-<n>.meta.json` exists and its `repo` matches the ref, ignoring case. Its key and scopes come from that file. The tool's output is never parsed: it is large, may be cut, and has stderr mixed in.
  3. If there are edited paths: the project is the repo key of the repo with the most edited paths (ties go to the cwd's repo, then to the first edited); scopes are the §9b scopes of that repo's edited paths, sorted and deduplicated, `""` dropped.
  4. Else if PRs were reviewed: the project is the first reviewed PR's key; scopes are the union of the reviewed PRs' scopes in that project. A session that only reviewed a PR is filed under that PR's project, wherever I started Claude Code.
  5. Else: the cwd's repo key, and the cwd's scope if it has one.
- **One log per session.** The project of the last flush is kept in its own file, `$VAULT_STATE_DIR/pending/<session id>.project`, written only by the flush under the `distill` lock (never by Stop, so the breadcrumb's writers can't lose it) and removed with the breadcrumb after the final flush. When a later flush (periodic or final) picks a different project, the flush first creates the new project's `sessions/` folder, moves the session log, same file name, there from the old project's (only if no file is there), and writes the new project to that file, then distills. So the session keeps a single log even if the distill then fails. Daily-note wikilinks use the file name, so they still resolve; the distiller updates the session's existing line in `10-Daily/<date>.md` in place, never adds a second.
- The distiller gets `Project key`, `Scopes` (comma-separated, may be empty) and `Reviewed PRs` (`owner/repo#n` list, may be empty). Session-log frontmatter adds `scopes: ["<scope>", …]` on **one line**, a flow sequence of double-quoted strings (`scopes: []` when none), so bash can read it. For each scope, it creates or updates `20-Projects/<key>/scopes/<scope>/README.md` (frontmatter: `title`, `type: scope`, `project`, `scope`): what the app or lib is, its status and open questions, the same way as the project README. Scope notes live under `scopes/` so a scope named `sessions`, `reviews` or `decisions` can't collide with the project's own folders. In **every** session, a PR I reviewed is recorded in the log, and its proposed changes are never written into a project or scope README as if they were the code's current state.
- **SessionStart** in a monorepo, when the cwd has a scope: inject `20-Projects/<key>/scopes/<scope>/README.md` in place of the project README if it exists (same 1,500-character cap; else the project README as before), and, either way, the two newest session logs whose `scopes` list contains that exact scope (falling back to the two newest overall). Only the newest 50 session logs are read. When the cwd has no scope, as before.
- Files matching `* [0-9].md` (cloud-sync conflict copies) are ignored everywhere notes are read.
- Existing notes are not moved or rewritten, except the session-log move above. Older session logs without `scopes` count as repo level.
