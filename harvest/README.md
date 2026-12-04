# harvest

Pulls the reviews you wrote on GitHub into the vault. GitHub access is the `gh` CLI already logged in on the machine. The command does not write to GitHub.

```bash
bun install
bun test
bun run typecheck
bun run build
```

`bun test` is the runner. The runtime and the bundler are Bun 1.3.

The bundle is `plugin/dist/harvest.mjs`. It is one ESM file, dependencies inlined, and it starts with `#!/usr/bin/env node`. Node 22.19 or newer.

```bash
node plugin/dist/harvest.mjs [sync|context|queue|lens prepare|lens apply]
```

No subcommand means `sync`. `--vault`, `--state`, and `--org` are optional. Vault and org resolve the flag, then `VAULT_*`, then `config.json` in the state directory, then the default in `docs/CONTRACTS.md` §1. The other settings stay env-only. A leading `~` is expanded.

`sync` writes `20-Projects/<owner>/<repo>/reviews/<owner>--<repo>-pr-<n>.md` and `<state>/harvest/<owner>/<repo>-<n>.json`. It is the only writer of those notes. `context` and `queue` print the JSON in §2b and §2c. `lens prepare` and `lens apply` call the lens effects and print their JSON.

## Libraries

Effect 4 (`effect` and `@effect/platform-node` 4.2). Arguments are a small parser. Exit code 2 is ours.

`gh` is spawned with `ChildProcess` from `effect/process`. Files go through `FileSystem` and `Path`. `NodeRuntime.runMain` runs the process. Exit 0 calls `process.exit(0)` because the runtime only exits on its own when the code is non-zero.

## Decisions

- Search qualifiers are whole seconds. The window from `lastSyncedAt` starts 15 minutes earlier. A search whose `total_count` is over 900 is split in half. A slice of one second that is still over 900 is logged with `ERROR` and paginated anyway.
- A `Retry-After` or rate-limit reset more than 120 seconds away fails the run. Primary rate limits are not retried. Secondary rate limits and HTTP 5xx are, up to four extra attempts.
- A thread that is both outdated and resolved is labeled `outdated`.
- `changed` is `owner/repo#n`, keyed by a sha256 of my reviews, my threads, and my issue comments. The brief file's mtime also counts. PR state and file lists do not.
- `--pr` and `context` update that hash and do not change `lastSyncedAt` or `retry`.
- Notes and harvested JSON are scrubbed, then pseudonymized. Context stdout keeps real logins.
- `baseRefName` is stored. The note has no field for it. Context JSON includes it.
- Logs for a run go to `<--state>/vault.log`.
- A missing or corrupt `review-sync.json` falls back to 90 days.
- A deleted pull request is a skip on sync. `context` of a missing pull request exits 4.
- Queue loads each open request with the same per-PR query, four at a time, rather than one aliased GraphQL document.
